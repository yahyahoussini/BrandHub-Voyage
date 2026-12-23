#!/usr/bin/env bash
# BrandHub Voyage with Docker Compose: one backup = the database + the uploaded files, as two dated archives.
#
#   voyage-db-<date>.dump.enc         the whole database (PostgreSQL "custom" format, restored with pg_restore)
#   voyage-files-<date>.tar.gz.enc    the uploaded files (the volume "voyage-files")
#
# Both are encrypted with the server's data key (DATA_KEY) on their way to the disk; keep a copy of the key outside
# this server. On an installation without a DATA_KEY they are written in clear, without ".enc", and the log says so.
#
# The same two files as the backup of the installation without Docker (../server-config/backup.sh), taken through
# the running containers "db" and "app". Run it as root or as a member of the group "docker":
#   sudo deploy/docker/backup.sh
# Every night at 02:30 (server time), one line in /etc/cron.d/voyage-backup (docs/HOSTING.md, Docker section):
#   30 2 * * * root /PATH/TO/brandhub-voyage/deploy/docker/backup.sh >> /var/log/voyage-backup.log 2>&1
#
# Settings come from the environment:
#   BACKUP_DIR         default /var/backups/voyage (must exist)
#   BACKUP_KEEP_DAYS   default 14   archives older than this many days are deleted, but only after a good backup
#   VOYAGE_ENV_FILE    default voyage.docker.env beside this script
#
# Ends with a code other than 0 as soon as anything fails, and never leaves a half-written archive
# under a final name. These archives sit on the same server: copy them somewhere else as well.
set -Eeuo pipefail
umask 077

log() { printf '[backup] %s\n' "$*"; }
die() { printf '[backup] FAILED: %s\n' "$*" >&2; exit 1; }

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
ENV_FILE=${VOYAGE_ENV_FILE:-$here/voyage.docker.env}
BACKUP_DIR=${BACKUP_DIR:-/var/backups/voyage}
KEEP_DAYS=${BACKUP_KEEP_DAYS:-14}

[[ $KEEP_DAYS =~ ^[0-9]+$ ]] && (( KEEP_DAYS >= 1 )) || die "BACKUP_KEEP_DAYS must be a whole number of days, 1 or more (got: $KEEP_DAYS)"
for program in docker gzip; do
  command -v "$program" >/dev/null 2>&1 || die "the program \"$program\" is not installed"
done
[[ -f $ENV_FILE ]] || die "the settings file $ENV_FILE does not exist"
[[ -d $BACKUP_DIR && -w $BACKUP_DIR ]] || die "the backup folder $BACKUP_DIR does not exist or cannot be written by $(id -un)"

compose() { docker compose --env-file "$ENV_FILE" -f "$here/docker-compose.yml" "$@"; }
running=$(compose ps --status running --services 2>/dev/null) || die "docker compose could not be asked (is Docker running, and may $(id -un) use it?)"
for service in db app; do
  grep -qx "$service" <<<"$running" || die "the container \"$service\" is not running: start the program first (docker compose ... up -d)"
done

if compose exec -T app sh -c '[ -n "$DATA_KEY" ]'; then
  suffix=.enc
  seal() { compose exec -T app node server.js seal-file - -; }
  unseal() { compose exec -T app node server.js open-file - - < "$1"; }
else
  log "WARNING: DATA_KEY is not set: this backup is written in clear"
  suffix=
  seal() { cat; }
  unseal() { cat -- "$1"; }
fi

stamp=$(date -u +%Y%m%d-%H%M%SZ)
db_final=$BACKUP_DIR/voyage-db-$stamp.dump$suffix
files_final=$BACKUP_DIR/voyage-files-$stamp.tar.gz$suffix
db_partial=$db_final.partial
files_partial=$files_final.partial
trap 'rm -f -- "$db_partial" "$files_partial"' EXIT

log "database -> $db_final"
compose exec -T db pg_dump -U voyage --format=custom voyage < /dev/null | seal > "$db_partial" || die "pg_dump did not finish"
# Read back to the end: a dump that cannot be opened, or cannot list its own contents, is not a backup.
unseal "$db_partial" | compose exec -T db sh -c 'pg_restore --list >/dev/null && cat >/dev/null' || die "the dump was written but cannot be read back"
mv -- "$db_partial" "$db_final"

log "uploaded files -> $files_final"
compose exec -T app tar -czf - -C /data . < /dev/null | seal > "$files_partial" || die "tar did not finish (was a file being written at that moment? run the backup again)"
unseal "$files_partial" | gzip -t || die "the files archive was written but cannot be read back"
mv -- "$files_partial" "$files_final"

# Old archives go only now, after a good backup: a backup that keeps failing never eats the last good ones.
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'voyage-db-*.dump' -o -name 'voyage-files-*.tar.gz' -o -name 'voyage-db-*.dump.enc' -o -name 'voyage-files-*.tar.gz.enc' \) -mtime +"$KEEP_DAYS" -print -delete | sed 's/^/[backup] removed old archive /'
log "done: $(du -h "$db_final" | cut -f1) database, $(du -h "$files_final" | cut -f1) files"
