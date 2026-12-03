#!/usr/bin/env bash
# p228: install the nightly Supabase dump on the droplet (Ubuntu 24.04). Run as root:
#   scp tools/backup/{install.sh,supabase-dump.sh} root@<droplet>:/root/ && bash /root/install.sh
# Installs postgresql-client-17 (PGDG apt repo; Supabase runs Postgres 15/17 and pg_dump must be
# the same major or newer) and rclone, the script, and a 03:17 UTC cron. Writes NO secrets: it
# creates /etc/bdoc-backup/env from a template and stops until you fill it in.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }
HERE=$(cd "$(dirname "$0")" && pwd)

apt-get update -qq
apt-get install -y -qq curl ca-certificates gnupg rclone
install -d /usr/share/postgresql-common/pgdg
curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc
. /etc/os-release
echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt ${VERSION_CODENAME}-pgdg main" > /etc/apt/sources.list.d/pgdg.list
apt-get update -qq
apt-get install -y -qq postgresql-client-17

install -m 755 "$HERE/supabase-dump.sh" /usr/local/bin/bdoc-supabase-dump
install -d -m 700 /etc/bdoc-backup
if [ ! -f /etc/bdoc-backup/env ]; then
  cat > /etc/bdoc-backup/env <<'EOF'
# Fill in, then: bdoc-supabase-dump   (first manual run)
SUPABASE_DB_URL=
RCLONE_REMOTE=bdocdrive:BDOC-Backups
HC_PING_URL=
KEEP=14
EOF
  chmod 600 /etc/bdoc-backup/env
fi

cat > /etc/cron.d/bdoc-db-backup <<'EOF'
# p228 nightly Supabase dump to Drive, newest 14 kept. Log: /var/log/bdoc-backup.log
17 3 * * * root /usr/local/bin/bdoc-supabase-dump >> /var/log/bdoc-backup.log 2>&1
EOF
chmod 644 /etc/cron.d/bdoc-db-backup

cat <<'EOF'
Installed. Two things left, both need secrets only Travon has:
 1. /etc/bdoc-backup/env: SUPABASE_DB_URL (Supabase Dashboard -> Connect -> Session pooler URI, with the DB password).
 2. rclone remote "bdocdrive": put the Drive service-account JSON at /etc/bdoc-backup/drive-sa.json (chmod 600), then
      rclone config create bdocdrive drive scope=drive service_account_file=/etc/bdoc-backup/drive-sa.json root_folder_id=<BDOC-Backups folder id>
    and share that Drive folder with the service account's email as Editor.
Then run once by hand:  /usr/local/bin/bdoc-supabase-dump
EOF
