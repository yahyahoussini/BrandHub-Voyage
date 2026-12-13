#!/bin/sh
# BrandHub Voyage: runs one of the program's own commands on the server, with the settings of /etc/voyage.env,
# as the system user "voyage" (so that anything it writes belongs to the program).
#
# Install:  sudo install -m 755 voyage-cli.sh /usr/local/bin/voyage-cli
#
#   sudo voyage-cli help
#   sudo voyage-cli create-admin you@example.com "Your Name"
#   sudo voyage-cli create-agency atlas-voyages "Atlas Voyages" owner@example.com "Owner Name"
#   sudo voyage-cli migrate
#   sudo voyage-cli seed-demo
#
# The service keeps running while a command runs. A one-time password is printed once, on your screen only.
set -eu

ENV_FILE=${VOYAGE_ENV_FILE:-/etc/voyage.env}
APP_DIR=${VOYAGE_APP_DIR:-/opt/voyage/app}
RUN_AS=${VOYAGE_USER:-voyage}

if [ "$#" -eq 0 ] || [ "$1" = "serve" ]; then
  echo "Give a command, for example: sudo voyage-cli help" >&2
  echo "(The server itself is started by systemd: sudo systemctl start voyage)" >&2
  exit 2
fi
if [ "$(id -u)" -ne 0 ]; then
  echo "Run it with sudo: the settings file can be read by root only." >&2
  exit 1
fi
[ -r "$ENV_FILE" ] || { echo "The settings file $ENV_FILE is missing." >&2; exit 1; }
[ -f "$APP_DIR/server.js" ] || { echo "The program is not in $APP_DIR (no server.js there)." >&2; exit 1; }

# Each NAME=value line is taken as it is written (the way systemd reads the same file): nothing in it is run.
while IFS= read -r line || [ -n "$line" ]; do
  case $line in
    '' | '#'*) continue ;;
    *=*) ;;
    *) continue ;;
  esac
  name=${line%%=*}
  case $name in
    '' | *[!A-Za-z0-9_]* | [0-9]*) continue ;;
  esac
  export "$name=${line#*=}"
done < "$ENV_FILE"
export NODE_ENV="${NODE_ENV:-production}"

cd "$APP_DIR"
exec runuser -u "$RUN_AS" -- node --enable-source-maps server.js "$@"
