# p202 droplet lockdown

Item 1b chunk A of the November master plan. Everything here runs on the droplet as root.
Netlify 404s `/tools/*`, so none of it is served by the site.

| File | Installed at | What it does |
|---|---|---|
| `apply-firewall.sh` | run from here | ufw: inbound SSH only; outbound DNS, NTP, DHCP, 80, 443 and 22 (git to GitHub). Everything else is dropped and logged as `[UFW BLOCK]`. Arms a 5-minute auto-disable unless run with `--no-rollback`. |
| `10-bdoc-hardening.conf` | `/etc/ssh/sshd_config.d/` | Keys only, root by key only, no X11 or agent forwarding, 3 auth tries, 30 s login grace. |
| `fail2ban-bdoc.local` | `/etc/fail2ban/jail.d/bdoc.local` | 5 failed SSH logins in 10 min → 1 h ban; 3 bans in a day → 1 week ban. |
| `bdoc-tripwire` | `/usr/local/bin/` | Compares the droplet with a saved baseline every 5 min and pings Healthchecks (`HC_TRIPWIRE` in `/etc/bdoc-alarm/pings.env`), which pages Telegram. |
| `bdoc-tripwire.service` / `.timer` | `/etc/systemd/system/` | Runs the tripwire 3 min after boot, then every 5 min. |

## Install (fresh droplet)

```bash
# 1. firewall: keep this SSH session open, then check a NEW login works within 5 minutes
bash apply-firewall.sh
systemctl stop bdoc-fw-rollback.timer        # only after the new login worked

# 2. ssh
install -m 0644 10-bdoc-hardening.conf /etc/ssh/sshd_config.d/
sshd -t && systemctl restart ssh             # then test a NEW login before closing this one

# 3. fail2ban
apt-get install -y fail2ban
install -m 0644 fail2ban-bdoc.local /etc/fail2ban/jail.d/bdoc.local
systemctl enable --now fail2ban && fail2ban-client status

# 4. tripwire (needs HC_TRIPWIRE in /etc/bdoc-alarm/pings.env)
install -m 0755 bdoc-tripwire /usr/local/bin/
install -m 0644 bdoc-tripwire.service bdoc-tripwire.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now bdoc-tripwire.timer
bdoc-tripwire accept                          # the timer's first run flags itself as a new service
```

## When the tripwire alerts

The Telegram message lists what changed. Look at it on the droplet:

- `NEW PUBLIC PORT …`: `ss -tulpn`. Something is listening on the internet that was not before.
- `SSH KEYS CHANGED …`: `cat /root/.ssh/authorized_keys`. A key was added or removed.
- `NEW ROOT-LEVEL ACCOUNT …`: `awk -F: '$3==0' /etc/passwd`.
- `SSHD CONFIG CHANGED` / `NEW ENABLED SERVICE …` / `SYSTEM CRONTAB CHANGED`: someone changed the system.
- `NEW PROGRAM …`: a program path that has never run here before. Alerts once, then is learned.
- `SUSPICIOUS PROGRAM …`: something running from `/tmp`, `/dev/shm` or a deleted file. Always alerts. Treat as an intrusion until proven otherwise.
- `BLOCKED OUTBOUND …`: the firewall stopped the droplet connecting out to that address and port. If a legitimate new feature needs it, add a `ufw allow out` rule to `apply-firewall.sh` and re-run it.
  (p215) Not paged: a blocked TCP packet sent *from* a port the accepted baseline listens on (sshd's 22) that is not a bare SYN. Those are sshd's late replies (last FIN or RST) to scanners, often just banned by fail2ban, after the firewall's connection tracking forgot the login. They caused the run of pages that started Nov 23. The OK ping body counts them (`clean; ignored N blocked late replies from served port 22`). A program connecting out sends a bare SYN from a random high port, so that still pages.
  `bdoc-tripwire egress [hours]` prints how the last N hours (default 72) of blocked packets are judged: `out` pages, `reply` is ignored. Read-only; it sends nothing.

If the change was expected (you installed something, rotated a key), run `bdoc-tripwire accept`.
Port, key, account, sshd, service and cron changes keep alerting every 5 minutes until accepted.

`bdoc-tripwire show` prints the current snapshot. State is in `/var/lib/bdoc-tripwire/`.

## Undo

```bash
ufw --force disable
rm /etc/ssh/sshd_config.d/10-bdoc-hardening.conf && systemctl restart ssh
systemctl disable --now fail2ban bdoc-tripwire.timer
```

Backups taken before the change: `/root/bdoc-backup-p202/` (sshd config and iptables rules).

## p205 canary (decoy credentials file)

`/root/.config/kgs-ops/credentials.env` holds fake ops-console credentials. Nobody legitimate ever reads it.

- auditd watches it (`bdoc-canary.rules`, key `bdoc-canary`). The tripwire reports every open within 5 minutes as
  `CANARY FILE OPENED at <time> exe=<program> comm=<name> uid=<user>`, and alerts if the file changes or disappears.
- The token inside it is also a site canary: anyone who tries it at `https://kgsbdoc.netlify.app/ops/auth` triggers
  "DROPLET DECOY CREDENTIAL USED" (`netlify/functions/canary.mjs` holds only its sha256).
- **Hermes and anyone else working on the droplet: don't open, grep through or back up `/root/.config/kgs-ops/`.**
  `grep -r /root …` will trip it. Exclude it (`--exclude-dir=kgs-ops`) or expect a page.
- Install: `KGS_OPS_TOKEN=<token> bash install-canary.sh`, then `bdoc-tripwire accept`.
- Live test (2026-11-19 20:38Z): `cat` of the file → `CANARY FILE OPENED … exe=/usr/bin/cat uid=0` → Telegram DOWN,
  next run clean → UP.
