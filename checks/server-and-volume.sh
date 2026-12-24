#!/usr/bin/env bash
# The program as a real service on a real Linux machine, then its data on a real encrypted volume: installed the way
# docs/HOSTING.md says (steps 5 to 8, 14 and 18), created, checked, closed, opened again.
#
# ONLY for a machine that is thrown away afterwards: it installs services, moves PostgreSQL's data and needs root.
#
#   sudo VOYAGE_THROWAWAY_MACHINE=yes RELEASE_DIR=/path/to/release/brandhub-voyage bash checks/server-and-volume.sh
#
# Secrets are made here for this run and are never printed.
set -Eeuo pipefail
[[ ${VOYAGE_THROWAWAY_MACHINE:-} == yes ]] || { echo "Only for a machine that is thrown away afterwards: see the top of this file." >&2; exit 2; }
[[ $(id -u) -eq 0 ]] || { echo "Run it with sudo." >&2; exit 2; }
[[ -f ${RELEASE_DIR:-}/server.js ]] || { echo "RELEASE_DIR must be the folder of a release." >&2; exit 2; }
[[ ! -e /opt/voyage && ! -e /etc/voyage.env ]] || { echo "BrandHub Voyage is already on this machine: nothing was touched." >&2; exit 2; }
command -v cryptsetup >/dev/null || { echo "cryptsetup is not installed." >&2; exit 2; }

HERE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mktemp -d)
IMAGE=/var/lib/voyage-volume.img
HEALTH=http://127.0.0.1:8080/healthz
WORD=direction@al-manar.example.test       # the demonstration owner's address: a word that is in the database
done_count=0
umask 077

ok() { done_count=$((done_count + 1)); printf 'ok %s - %s\n' "$done_count" "$*"; }
bad() { printf 'not ok %s - %s\n' "$((done_count + 1))" "$*"; exit 1; }
explain() {
  local code=$?
  trap - ERR EXIT
  if (( code != 0 )); then
    echo "--- the services, for whoever reads this failure"
    systemctl status voyage postgresql@16-main voyage-backup --no-pager -n 0 2>&1 | head -40 || true
    # Requests carry no names, but a one-time password is printed on the screen of the command that made it: not here.
    journalctl -u voyage -u voyage-backup -n 40 --no-pager 2>/dev/null | cut -c1-300 || true
  fi
  rm -rf "$WORK"
  exit "$code"
}
trap explain EXIT

answers_up() { [[ $(curl -fsS --max-time 5 "$HEALTH" 2>/dev/null) == '{"ok":true}' ]]; }
wait_up() { for _ in $(seq 60); do if answers_up; then return 0; fi; sleep 1; done; return 1; }
counts() { runuser -u postgres -- psql -d voyage -Atc "SELECT (SELECT count(*) FROM person), (SELECT count(*) FROM booking), (SELECT count(*) FROM payment), (SELECT sum(amount_minor) FROM payment)"; }
readable_in() { LC_ALL=C grep -aqF -- "$WORD" "$1"; }
volume() { python3 "$HERE/lib/answer.py" "$1" /usr/local/sbin/voyage-volume "${@:2}"; }

# ── The program as a service ────────────────────────────────────────────────────────────────────────────────
[[ -x /usr/bin/node ]] || install -m 755 "$(command -v node)" /usr/bin/node
systemctl start postgresql
for _ in $(seq 30); do if runuser -u postgres -- psql -Atc 'SELECT 1' >/dev/null 2>&1; then break; fi; sleep 1; done
[[ $(runuser -u postgres -- psql -Atc 'SHOW server_version_num') == 16* ]] || bad "PostgreSQL 16 is not what runs here"
PASSWORD=$(openssl rand -hex 24)
runuser -u postgres -- psql -q -v ON_ERROR_STOP=1 >/dev/null <<SQL
CREATE ROLE voyage LOGIN PASSWORD '$PASSWORD';
CREATE ROLE voyage_tenant NOLOGIN;
GRANT voyage_tenant TO voyage;
CREATE DATABASE voyage OWNER voyage;
SQL
useradd --system --user-group --no-create-home --shell /usr/sbin/nologin voyage
mkdir -m 755 /opt/voyage
cp -r "$RELEASE_DIR" /opt/voyage/app
chown -R root:root /opt/voyage
chmod -R u=rwX,go=rX /opt/voyage
(umask 022 && cd /opt/voyage/app && npm ci --omit=dev --ignore-scripts --no-audit --no-fund >"$WORK/npm.log" 2>&1) || { tail -20 "$WORK/npm.log"; bad "the packages of the program could not be installed"; }
CONFIG=/opt/voyage/app/server-config
install -m 755 "$CONFIG/voyage-cli.sh" /usr/local/bin/voyage-cli
install -m 755 "$CONFIG/backup.sh" /usr/local/bin/voyage-backup
install -m 755 "$CONFIG/voyage-volume.sh" /usr/local/sbin/voyage-volume
install -m 644 "$CONFIG/voyage.service" "$CONFIG/voyage-backup.service" "$CONFIG/voyage-backup.timer" /etc/systemd/system/
install -d -o voyage -g voyage -m 750 /var/backups/voyage
sed -e "s/PUT-THE-DATABASE-PASSWORD-HERE/$PASSWORD/" -e "s/^DATA_KEY=.*/DATA_KEY=$(openssl rand -hex 32)/" -e "s/^CONSOLE_SETUP_CODE=.*/CONSOLE_SETUP_CODE=$(openssl rand -hex 16)/" "$CONFIG/voyage.env.example" > /etc/voyage.env
systemctl daemon-reload
systemctl enable --now voyage >/dev/null 2>&1
wait_up || bad "the service does not answer"
[[ $(systemctl show voyage -p User --value) == voyage && $(systemctl show voyage -p ProtectSystem --value) == strict ]] || bad "the service does not run with its protections"
ok "the program runs as a systemd service, as the user voyage, with every protection of voyage.service"

SEED_DEMO_ALLOW=1 voyage-cli seed-demo >"$WORK/seed.log" 2>&1 || { grep -viE 'passe|password' "$WORK/seed.log" | tail -5 | cut -c1-300; bad "the demonstration agency could not be loaded"; }
rm -f "$WORK/seed.log"
before=$(counts)
runuser -u voyage -- sh -c "mkdir -p /var/lib/voyage/files/check && echo '$WORD' > /var/lib/voyage/files/check/marker"
systemctl enable --now voyage-backup.timer >/dev/null 2>&1
systemctl start voyage-backup || bad "the backup service failed"
compgen -G '/var/backups/voyage/voyage-db-*.dump.enc' >/dev/null || bad "no encrypted backup was written"
ok "the nightly backup runs as its own service and writes an encrypted archive"

systemctl kill -s KILL voyage; sleep 1
wait_up || bad "the service did not come back after it was killed"
ok "killed, the program is started again by systemd"

# ── The encrypted volume ────────────────────────────────────────────────────────────────────────────────────
PASSPHRASE="check $(openssl rand -hex 12)"
printf '%s\n%s\n%s\n' "$PASSPHRASE" "$PASSPHRASE" "$PASSPHRASE" > "$WORK/create"
printf '%s\n' "$PASSPHRASE" > "$WORK/open"
printf 'not it\nnot it\nnot it\n' > "$WORK/wrong"

volume "$WORK/create" create 3 || bad "create failed"
wait_up || bad "after create the program does not answer"
[[ $(counts) == "$before" ]] || bad "after create the data is not the same"
cryptsetup isLuks --type luks2 "$IMAGE" || bad "the volume is not LUKS2"
[[ $(dmsetup table voyage-volume) == *" crypt "* ]] || bad "nothing encrypts between the volume and its file"
for place in /var/lib/postgresql /var/lib/voyage /var/backups/voyage; do mountpoint -q "$place" || bad "$place is not on the volume"; done
ok "the volume is made (LUKS2), the data is in it, the program runs on it with the same customers, sales and payments"

volume /dev/null finish || bad "finish failed"
for clear in /var/lib/postgresql.clear /var/lib/voyage.clear /var/backups/voyage.clear /etc/voyage.env.clear; do [[ ! -e $clear ]] || bad "$clear is still there"; done
ok "finish deletes the clear copies"

runuser -u postgres -- psql -d voyage -qc CHECKPOINT; sync
readable_in /dev/mapper/voyage-volume || bad "the word looked for is not in the open volume: the next check would prove nothing"
volume /dev/null close || bad "close failed"
[[ ! -e /dev/mapper/voyage-volume ]] || bad "the volume is still open"
if answers_up; then bad "the program still answers"; fi
if readable_in "$IMAGE"; then bad "the word can be read in the closed volume"; fi
[[ -z $(ls -A /var/lib/postgresql) && -z $(ls -A /var/lib/voyage) && -z $(ls -A /var/backups/voyage) ]] || bad "something is left in the folders"
if cat /etc/voyage.env >/dev/null 2>&1; then bad "the settings can still be read"; fi
ok "closed: the site is down, the folders are empty, and an address that was readable in the open volume is nowhere in its file"

systemctl start postgresql voyage || true; sleep 5
if answers_up || [[ -n $(ls -A /var/lib/postgresql) ]]; then bad "something started without the volume"; fi
ok "as after a restart: started without the volume, neither PostgreSQL nor the program runs, and no new empty database appears"

if volume "$WORK/wrong" open; then bad "a wrong passphrase opened the volume"; fi
[[ ! -e /dev/mapper/voyage-volume ]] || bad "a wrong passphrase left the volume open"
ok "a wrong passphrase opens nothing"

volume "$WORK/open" open || bad "open failed"
wait_up || bad "after open the program does not answer"
[[ $(counts) == "$before" ]] || bad "after open the data is not the same"
[[ $(cat /var/lib/voyage/files/check/marker) == "$WORD" ]] || bad "the uploaded files did not come back"
systemctl start voyage-backup || bad "the backup does not run on the volume"
ok "opened with the passphrase: the program answers, every count is the same, the files are back, the backup runs"
echo "$done_count checks passed on $(. /etc/os-release && echo "$PRETTY_NAME"), kernel $(uname -r)"
