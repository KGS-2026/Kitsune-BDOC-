#!/usr/bin/env bash
# p228: nightly Supabase dump -> Google Drive, keep the newest 14.
# Runs on the droplet from /etc/cron.d/bdoc-db-backup (installed by tools/backup/install.sh).
#
# Secrets come only from /etc/bdoc-backup/env (mode 600, root), never from this file:
#   SUPABASE_DB_URL   postgresql://postgres.<ref>:<db password>@aws-0-<region>.pooler.supabase.com:5432/postgres
#                     (Dashboard -> Connect -> Session pooler; port 5432, NOT 6543 transaction pooler)
#   RCLONE_REMOTE     e.g. bdocdrive:BDOC-Backups   (rclone remote using a Drive service account,
#                     its JSON at /etc/bdoc-backup/drive-sa.json, folder shared with the SA as Editor)
#   HC_PING_URL       optional healthchecks.io ping URL; /fail is hit on any error
# Exit codes: 0 ok, 2 missing config, other = the failing command's code.
set -euo pipefail
umask 077

ENV_FILE=/etc/bdoc-backup/env
[ -r "$ENV_FILE" ] || { echo "bdoc-backup: $ENV_FILE missing, nothing to do" >&2; exit 2; }
# shellcheck disable=SC1090
. "$ENV_FILE"
: "${SUPABASE_DB_URL:?set in $ENV_FILE}" "${RCLONE_REMOTE:?set in $ENV_FILE}"
KEEP="${KEEP:-14}"
PG_DUMP="${PG_DUMP:-/usr/lib/postgresql/17/bin/pg_dump}"
command -v "$PG_DUMP" >/dev/null 2>&1 || PG_DUMP=pg_dump

ping_hc() { [ -n "${HC_PING_URL:-}" ] && curl -fsS -m 10 --retry 3 "${HC_PING_URL}$1" >/dev/null 2>&1 || true; }
trap 'ping_hc /fail' ERR
ping_hc /start

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
WORK=$(mktemp -d /var/tmp/bdoc-backup.XXXXXX)
trap 'rm -rf "$WORK"' EXIT
OUT="$WORK/bdoc-supabase-$STAMP.dump"

# Custom format (-Fc) is compressed and restores table by table with pg_restore.
# auth and storage schemas are included so a rebuild keeps users; Supabase-owned
# extension objects are skipped by --no-owner/--no-privileges on restore, not here.
"$PG_DUMP" "$SUPABASE_DB_URL" -Fc --no-comments --schema=public --schema=auth --schema=storage -f "$OUT"
[ -s "$OUT" ] || { echo "bdoc-backup: empty dump" >&2; exit 3; }
sha256sum "$OUT" | awk '{print $1}' > "$OUT.sha256"

rclone copy "$OUT" "$RCLONE_REMOTE" --drive-use-trash=false
rclone copy "$OUT.sha256" "$RCLONE_REMOTE"

# Retention: keep the newest $KEEP dumps (names sort by UTC stamp).
mapfile -t ALL < <(rclone lsf "$RCLONE_REMOTE" --include 'bdoc-supabase-*.dump' | sort)
if [ "${#ALL[@]}" -gt "$KEEP" ]; then
  for f in "${ALL[@]:0:${#ALL[@]}-KEEP}"; do
    rclone deletefile "$RCLONE_REMOTE/$f" --drive-use-trash=false
    rclone deletefile "$RCLONE_REMOTE/$f.sha256" --drive-use-trash=false 2>/dev/null || true
  done
fi

echo "bdoc-backup: ok $STAMP $(stat -c %s "$OUT") bytes, kept $(( ${#ALL[@]} < KEEP ? ${#ALL[@]} : KEEP ))"
ping_hc ""
