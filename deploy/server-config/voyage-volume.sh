#!/usr/bin/env bash
# BrandHub Voyage: keeps the whole data of the server on an encrypted volume (LUKS2, the encryption built into Linux).
#
#   sudo voyage-volume create 20     makes a 20 GB volume, asks you to choose its passphrase, moves the data in
#   sudo voyage-volume finish        after you checked that everything works: deletes the clear copies left behind
#   sudo voyage-volume open          after every restart of the server: asks the passphrase and starts the program
#   sudo voyage-volume close         stops the program and locks the volume
#   sudo voyage-volume status        says whether it is open
#
# Install:  sudo apt install -y cryptsetup
#           sudo install -m 755 voyage-volume.sh /usr/local/sbin/voyage-volume
#
# What goes in: the PostgreSQL data (every agency's customers, sales, money), the uploaded files, the backups and the
# settings file with its secrets. While the volume is closed, whoever holds the server's disk, a snapshot of it or a
# copy of the volume's file reads nothing at all.
#
# What it costs: after a restart the site stays down until somebody types the passphrase here. The passphrase is
# never written on the server, that is the point: keep it in a password manager. Lost, the data is lost with it.
#
# What it does not do: while the volume is open, the running server can read its data, like any server. It protects a
# disk that is copied, seized, stolen or thrown away, not a server somebody has broken into.
#
# Best done before the first agency enters anything: a file deleted from a disk can sometimes still be recovered.
set -Eeuo pipefail
umask 077

ROOT=${VOYAGE_VOLUME_ROOT:-}                      # only for a rehearsal: a folder that stands for "/"
IMAGE=$ROOT/var/lib/voyage-volume.img
NAME=voyage-volume
MAPPER=${VOYAGE_VOLUME_MAPPER:-/dev/mapper/$NAME}
MOUNT=$ROOT/srv/voyage-volume
MARK=$MOUNT/.open
ENV_FILE=$ROOT/etc/voyage.env
UNITS=$ROOT/etc/systemd/system
# Folder on the server : its name inside the volume.
FOLDERS=("$ROOT/var/lib/postgresql:postgresql" "$ROOT/var/lib/voyage:voyage" "$ROOT/var/backups/voyage:backups")
# These must never start on an empty folder: without the volume they do not start at all.
GUARDED=(postgresql.service postgresql@.service voyage.service voyage-backup.service)

say() { printf '[volume] %s\n' "$*"; }
die() { printf '[volume] STOPPED: %s\n' "$*" >&2; exit 1; }

is_open() { [[ -e $MAPPER ]]; }
is_mounted() { mountpoint -q "$1"; }

start_services() {
  systemctl start postgresql
  systemctl start voyage
  if systemctl is-enabled --quiet voyage-backup.timer 2>/dev/null; then systemctl start voyage-backup.timer; fi
}

stop_services() {
  systemctl stop voyage-backup.timer voyage-backup.service voyage 2>/dev/null || true
  # "postgresql" is only an umbrella on Debian and Ubuntu: stopping it alone comes back while the database itself
  # (postgresql@16-main) is still writing its last pages. Named here, systemctl waits for it.
  systemctl stop 'postgresql@*.service' postgresql
}

bind_folders() {
  local pair place inside
  for pair in "${FOLDERS[@]}"; do
    place=${pair%%:*} inside=$MOUNT/${pair#*:}
    [[ -d $inside ]] || continue
    is_mounted "$place" || mount --bind "$inside" "$place"
  done
}

unbind_folders() {
  local pair place
  for pair in "${FOLDERS[@]}"; do
    place=${pair%%:*}
    if is_mounted "$place"; then umount "$place"; fi
  done
}

create() {
  local size=${1:-}
  [[ $size =~ ^[1-9][0-9]{0,4}$ ]] || die "say how many gigabytes, for example: sudo voyage-volume create 20"
  [[ ! -e $IMAGE ]] || die "there is already a volume ($IMAGE)"
  for program in cryptsetup mkfs.ext4 mountpoint fallocate; do command -v "$program" >/dev/null || die "the program \"$program\" is not installed (sudo apt install -y cryptsetup)"; done
  [[ -f $ENV_FILE && ! -L $ENV_FILE ]] || die "$ENV_FILE is missing: install the program first (steps 5 to 8 of the guide)"
  [[ -d ${FOLDERS[0]%%:*} ]] || die "PostgreSQL's data was not found in ${FOLDERS[0]%%:*}"

  local pair place used=0 free
  for pair in "${FOLDERS[@]}"; do
    place=${pair%%:*}
    if [[ -d $place ]]; then used=$((used + $(du -sm "$place" | cut -f1))); fi
  done
  (( used * 2 < size * 1024 )) || die "the data already takes $used MB: choose a volume at least twice that, with room to grow"
  free=$(df -Pm "$(dirname "$IMAGE")" | awk 'NR==2 {print $4}')
  (( free > size * 1024 + 1024 )) || die "the disk has $free MB free: not enough for a volume of $size GB"

  say "choose the passphrase of the volume: at least 5 random words, kept in a password manager."
  say "It is asked twice now, then after every restart of this server. Nobody can recover it."
  # Until the data has moved, stopping here leaves everything as it was.
  trap 'undo_create' ERR
  fallocate -l "${size}G" "$IMAGE"
  chmod 600 "$IMAGE"
  cryptsetup luksFormat --type luks2 --batch-mode --verify-passphrase "$IMAGE"
  say "type it once more to open the volume"
  cryptsetup open "$IMAGE" "$NAME"
  mkfs.ext4 -q "$MAPPER"
  mkdir -p "$MOUNT"
  mount "$MAPPER" "$MOUNT"
  chmod 711 "$MOUNT"

  say "stopping the program and moving the data in"
  stop_services
  [[ -z $(find "${FOLDERS[0]%%:*}" -maxdepth 3 -name postmaster.pid -print -quit) ]] || { say "PostgreSQL did not stop"; undo_create; }
  for pair in "${FOLDERS[@]}"; do
    place=${pair%%:*}
    [[ -d $place ]] || continue
    cp -a "$place" "$MOUNT/${pair#*:}"
    diff -rq --no-dereference "$place" "$MOUNT/${pair#*:}" | head -5 || { say "the copy of $place is not identical"; undo_create; }
  done
  cp -a "$ENV_FILE" "$MOUNT/voyage.env"
  cmp -s "$ENV_FILE" "$MOUNT/voyage.env" || { say "the copy of $ENV_FILE is not identical"; undo_create; }
  touch "$MARK"

  # From here on the copies are complete: the originals are set aside, not deleted.
  trap - ERR
  for pair in "${FOLDERS[@]}"; do
    place=${pair%%:*}
    [[ -d $place ]] || continue
    mv "$place" "$place.clear"
    mkdir "$place"
    chown --reference="$place.clear" "$place"
    chmod --reference="$place.clear" "$place"
  done
  mv "$ENV_FILE" "$ENV_FILE.clear"
  ln -s "$MOUNT/voyage.env" "$ENV_FILE"
  local unit
  for unit in "${GUARDED[@]}"; do
    mkdir -p "$UNITS/$unit.d"
    printf '# Written by voyage-volume: never start without the encrypted volume.\n[Unit]\nConditionPathExists=%s\n' "$MARK" > "$UNITS/$unit.d/voyage-volume.conf"
    chmod 755 "$UNITS/$unit.d"
    chmod 644 "$UNITS/$unit.d/voyage-volume.conf"
  done
  systemctl daemon-reload
  bind_folders
  start_services
  say "done. Open the site, sign in, open a customer and a scan. Then: sudo voyage-volume finish"
  if [[ -n $(swapon --noheadings 2>/dev/null || true) ]]; then
    say "NOTE: this server has swap: parts of its memory can be written to the disk in clear. Encrypt or remove the swap (sudo swapoff -a, and its line in /etc/fstab)."
  fi
}

undo_create() {
  trap - ERR
  say "something failed: undoing. Your data was not moved."
  if is_mounted "$MOUNT"; then umount "$MOUNT"; fi
  if is_open; then cryptsetup close "$NAME"; fi
  rm -f -- "$IMAGE"
  start_services || true
  exit 1
}

finish() {
  [[ -e $MARK && -L $ENV_FILE ]] || die "the volume is not open"
  curl -fsS --max-time 10 "http://127.0.0.1:$(sed -n 's/^PORT=//p' "$ENV_FILE")/healthz" >/dev/null || die "the program does not answer: nothing was deleted"
  local pair place
  for pair in "${FOLDERS[@]}"; do
    place=${pair%%:*}
    if [[ -d $place.clear ]]; then
      find "$place.clear" -type f -exec shred -n 1 -u -- {} +
      rm -rf -- "$place.clear"
    fi
  done
  if [[ -f $ENV_FILE.clear ]]; then shred -n 1 -u -- "$ENV_FILE.clear"; fi
  say "the clear copies are gone. On an SSD or a rented server the provider's disk may keep old blocks for a while: if real customers were already in there, change the passwords and the DATA_KEY as well."
}

open_volume() {
  [[ -f $IMAGE ]] || die "there is no volume yet: sudo voyage-volume create 20"
  is_open || cryptsetup open "$IMAGE" "$NAME"
  is_mounted "$MOUNT" || mount "$MAPPER" "$MOUNT"
  [[ -e $MARK ]] || die "this volume is empty: it was never finished"
  bind_folders
  start_services
  say "open, and the program is starting"
}

close_volume() {
  stop_services
  unbind_folders
  if is_mounted "$MOUNT"; then umount "$MOUNT"; fi
  if is_open; then cryptsetup close "$NAME"; fi
  say "closed: the site is down and the data unreadable until: sudo voyage-volume open"
}

[[ $(id -u) -eq 0 ]] || die "run it with sudo"
case ${1:-} in
  create) create "${2:-}" ;;
  finish) finish ;;
  open) open_volume ;;
  close) close_volume ;;
  status)
    if [[ -e $MARK ]]; then say "open"; elif [[ -f $IMAGE ]]; then say "closed"; else say "no volume on this server"; fi
    ;;
  *) sed -n '2,/^set -E/p' "$0" | sed -n 's/^# \{0,1\}//p' ;;
esac
