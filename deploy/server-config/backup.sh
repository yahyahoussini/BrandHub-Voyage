#!/usr/bin/env bash
# BrandHub Voyage: one backup = the database + the uploaded files, as two dated archives.
#
#   voyage-db-<date>.dump         the whole database (PostgreSQL "custom" format, restored with pg_restore)
#   voyage-files-<date>.tar.gz    the uploaded-files folder (DATA_DIR)
#
# Run by voyage-backup.timer every night. By hand:
#   sudo systemctl start voyage-backup && sudo journalctl -u voyage-backup -n 20 --no-pager
#
# Settings come from the environment (the timer's service reads /etc/voyage.env):
#   DATABASE_URL       required   the same address the program uses
#   DATA_DIR           required   the uploaded-files folder
#   BACKUP_DIR         default /var/backups/voyage
#   BACKUP_KEEP_DAYS   default 14   archives older than this many days are deleted, but only after a good backup
#
# Ends with a code other than 0 as soon as anything fails, and never leaves a half-written archive
# under a final name. These archives sit on the same server: copy them somewhere else as well.
set -Eeuo pipefail
umask 077

log() { printf '[backup] %s\n' "$*"; }
die() { printf '[backup] FAILED: %s\n' "$*" >&2; exit 1; }

: "${DATABASE_URL:?DATABASE_URL is not set}"
: "${DATA_DIR:?DATA_DIR is not set}"
BACKUP_DIR=${BACKUP_DIR:-/var/backups/voyage}
KEEP_DAYS=${BACKUP_KEEP_DAYS:-14}

[[ $KEEP_DAYS =~ ^[0-9]+$ ]] && (( KEEP_DAYS >= 1 )) || die "BACKUP_KEEP_DAYS must be a whole number of days, 1 or more (got: $KEEP_DAYS)"
for program in pg_dump pg_restore tar gzip node; do
  command -v "$program" >/dev/null 2>&1 || die "the program \"$program\" is not installed"
done
[[ -d $BACKUP_DIR && -w $BACKUP_DIR ]] || die "the backup folder $BACKUP_DIR does not exist or cannot be written by $(id -un)"

# The database address is split into the PG* variables, so that the password never appears on a command line
# (other users of the machine can read command lines). Node reads the address exactly as the program does.
connection=()
while IFS= read -r -d '' part; do connection+=("$part"); done < <(
  node -e '
    const u = new URL(process.env.DATABASE_URL);
    if (!/^postgres(ql)?:$/.test(u.protocol)) process.exit(1);
    const d = (s) => decodeURIComponent(s);
    const parts = [u.hostname || u.searchParams.get("host") || "", u.port || "5432", d(u.username), d(u.password), d(u.pathname.replace(/^\//, "")), u.searchParams.get("sslmode") || ""];
    if (parts.some((p) => /[\0\n]/.test(p))) process.exit(1);
    process.stdout.write(parts.map((p) => p + "\0").join(""));
  ' 2>/dev/null || true
)
(( ${#connection[@]} == 6 )) || die "DATABASE_URL could not be read: expected postgres://user:password@host:port/database"
[[ -n ${connection[2]} && -n ${connection[4]} ]] || die "DATABASE_URL has no user or no database name"
export PGHOST=${connection[0]} PGPORT=${connection[1]} PGUSER=${connection[2]} PGPASSWORD=${connection[3]} PGDATABASE=${connection[4]}
[[ -z ${connection[5]} ]] || export PGSSLMODE=${connection[5]}
[[ -n $PGHOST ]] || unset PGHOST
unset DATABASE_URL

stamp=$(date -u +%Y%m%d-%H%M%SZ)
db_final=$BACKUP_DIR/voyage-db-$stamp.dump
files_final=$BACKUP_DIR/voyage-files-$stamp.tar.gz
db_partial=$db_final.partial
files_partial=$files_final.partial
trap 'rm -f -- "$db_partial" "$files_partial"' EXIT

log "database $PGDATABASE -> $db_final"
pg_dump --format=custom --file="$db_partial" || die "pg_dump did not finish"
# A dump that cannot list its own contents is not a backup.
pg_restore --list "$db_partial" >/dev/null || die "the dump was written but cannot be read back"
mv -- "$db_partial" "$db_final"

if [[ -d $DATA_DIR ]]; then
  log "uploaded files $DATA_DIR -> $files_final"
  tar -czf "$files_partial" -C "$DATA_DIR" . || die "tar did not finish (was a file being written at that moment? run the backup again)"
  gzip -t "$files_partial" || die "the files archive was written but cannot be read back"
  mv -- "$files_partial" "$files_final"
else
  # Normal until the first file is uploaded: the program creates the folder then.
  log "no uploaded-files folder yet ($DATA_DIR): database only"
fi

# Old archives go only now, after a good backup: a backup that keeps failing never eats the last good ones.
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'voyage-db-*.dump' -o -name 'voyage-files-*.tar.gz' \) -mtime +"$KEEP_DAYS" -print -delete | sed 's/^/[backup] removed old archive /'
log "done: $(du -h "$db_final" | cut -f1) database$( [[ -f $files_final ]] && printf ', %s files' "$(du -h "$files_final" | cut -f1)" )"
