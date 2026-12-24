# Hosting BrandHub Voyage on your own server

These are the steps to put BrandHub Voyage on your own VPS: the agencies' application at
`https://voyage.brandhub.ma` and your back office at `https://voyage.brandhubos.cloud`.
One program serves both names, with a PostgreSQL database beside it. Follow the steps in order.

## Read this first: what has been tried and what has not

**This package has never been installed on a real server.** It was rehearsed from the release zip on the
machine that built it, on 2026-12-14, with the commands of this guide wherever that machine allows them.
Nothing was deployed, registered or bought for you. The tables say exactly what was tried there and what was not.

| Tried on the build machine (Ubuntu 24.04, Node 22.23, PostgreSQL 16.15) | Result |
|---|---|
| Making the release (`npm run release`): folder, zip and `.sha256` | worked |
| Step 5.3 typed as the `postgres` superuser on a fresh database server, with `ALTER ROLE voyage PASSWORD` in place of the interactive `\password` | worked: the user may create neither databases nor roles, has `voyage_tenant`, owns its database |
| Step 6: the system user (`useradd`), `sha256sum -c`, `unzip`, the move to `/opt/voyage/app` owned by root, the `install` lines of step 6.5 | worked |
| `npm install --omit=dev` (step 6.4) in the unpacked release | worked: `added 66 packages`, 0 vulnerabilities reported, `package-lock.json` left unchanged |
| The program started from `/opt/voyage/app` as the user `voyage`, with only the settings of `/etc/voyage.env` (started by hand, not by systemd) | worked; at the first start it applied its 26 database migrations with the database user of step 5.3 |
| nginx 1.24 (Ubuntu's own package) with the two nginx files of this package and test certificates made on the spot, put where certbot puts the real ones | `nginx -t` successful; every check of step 13 answered as written |
| Caddy 2.6.2 (Ubuntu's own package) with the `Caddyfile` of this package; for the run, a copy that makes its own test certificates | `caddy validate` said `Valid configuration`; every check of step 13 answered as written |
| The back office from an address that is not yours, also with an invented `X-Forwarded-For` header | refused by the web server (403), nginx and Caddy alike |
| The same when the web server lets the address in but `CONSOLE_ALLOWED_IPS` does not name it | refused by the program itself (404) |
| The back office on the public name, also with an invented `X-Forwarded-Host` header; the agencies' API on the private name | refused (404) |
| Step 10 through the web server: wrong setup code, right setup code, the authenticator app, sign-in with and without its code | refused, then worked; the list of agencies was refused until the authenticator was linked |
| `voyage-cli create-admin`, `create-agency`, `seed-demo` (refused without `SEED_DEMO_ALLOW=1`, then 205 requests in about 6 seconds, then "already exists" the second time) | worked; the agency owner signed in on the public name and changed the one-time password |
| A file sent and fetched back through the web server; a file of 10.5 MB; a file of 12 MB | same file back; refused by the program ("larger than 10 MB"); refused by the web server (413) |
| `backup.sh` as the user `voyage`, the restore drill of step 14.3, the real restore of step 14.4 | worked: same counts of sale files, payments and journal lines before and after; sign-in and download of an uploaded file on the restored copy |
| Step 15, the update: new zip checked and unpacked, program stopped, folders swapped, `npm install --omit=dev`, program started, the line of 15.4 | worked: `{"ok":true}`, the checks of step 13 answered as before |
| `voyage.service`, `voyage-backup.service`, `voyage-backup.timer` read by `systemd-analyze verify`; `voyage.service` rated by `systemd-analyze security` | no mistake found in the files; exposure 2.9, "OK" |
| **Docker** (Docker 29.10, Compose 5.8): the image built from `deploy/docker/Dockerfile`, then `docker compose up` with the program, PostgreSQL 16.16 and Caddy 2.11.9 (Caddy with a copy of its file that makes test certificates) | built and started; `app` and `db` healthy, the 26 migrations applied on the empty database; the program runs as the user `node` and cannot write its own files; port 8080 on `127.0.0.1` only, the database not published |
| Docker: the checks of step 13 through Caddy, the back office from an address that is not allowed (also with an invented `X-Forwarded-For`), then allowed after the two address lines were changed and `up -d` run again | answered as written: 403 from Caddy, then the back office; `http` sent to `https`; the back office refused on the public name (404) |
| Docker: `create-admin`, `create-agency`, `seed-demo` (refused without `SEED_DEMO_ALLOW=1`), sign-in of an agency's owner and of an administrator with the authenticator, one agency asking for another agency's customer, a file sent and fetched back, files of 10.8 MB and 12 MB | worked; the other agency's customer was "not found"; same file back; refused by the program ("larger than 10 MB"); refused by Caddy (413) |
| Docker: `deploy/docker/backup.sh`, the restore drill, `down` then `up`, the real restore of the Docker section (both data volumes erased, the role, the dump, the files), the image built again from changed code and the containers replaced | worked: same counts of agencies, customers, sale files, payments and journal lines before and after; sign-in and download of an uploaded file on the restored copy |
| Docker: the same real restore **without** the `CREATE ROLE` line | `pg_restore` printed one error per table and the rules between agencies were lost. The program now refuses to start on such a database and its log says what to run (before this test it started and failed on every request of an agency) |

| NOT tried anywhere | What it means for you |
|---|---|
| A real VPS, DNS, the firewall (`ufw`), real certificates (certbot, Caddy's automatic ones) | Steps 3, 4, the certificate parts of step 9 and checks 8 and 9 of step 13 are written from how these tools work, not from a run. The certificates of the rehearsal were test ones made on the machine |
| The backup timer firing at night, a reboot | On 2026-12-24 the program ran as a systemd service with the protections of `voyage.service` on GitHub's Ubuntu 24.04, came back after it was killed, and the backup service wrote its archive. The machine was not restarted, and the timer was switched on but its hour did not come |
| Caddy from its own repository (step 9, path A) | The rehearsal used Ubuntu's older Caddy (2.6.2). The repository lines of path A install a newer one and were not run |
| The NodeSource and PostgreSQL package sources (steps 4 and 5), `scp`, `sudo` itself | The build machine already had Node and PostgreSQL, and the work there is done as root |
| `\password voyage` typed by hand (step 5.3) | Replaced in the rehearsal by `ALTER ROLE voyage PASSWORD`, which does the same thing without asking |
| Docker with real certificates, visitors from the internet, a reboot, the cron line of the nightly backup | Caddy in Docker made test certificates, as in the rehearsal without Docker. The only visitor was the build machine itself, which the containers saw as `172.18.0.1`: that Docker passes a real visitor's address on to Caddy is how Docker's usual installation on Linux works, not something that was watched. Check 6 of step 13 is your proof |
| `docker compose ... up -d --build` in one line | The build machine reaches the internet through a filter with its own certificate, so the image was built by `docker build` from a copy of the Dockerfile with that certificate added to its two build stages, and `up -d` then started it. The stage that makes the final image was not changed |
| Of what was added on 2026-12-23: the shared back office over the internet (step 20) | See each step for what was rehearsed. The encrypted backup and its restore were run on the build machine from the release folder (same customers, identical file), without `sudo` and `voyage-cli`: do the restore drill of step 14.3 on your server before you rely on a backup |
| A server reached over IPv6 | The build machine has none. The nginx files listen on IPv4 only, on purpose (step 3 adds no AAAA record) |
| The screens in a browser, through the web server | Only the server's answers were checked, with `curl`. On 2026-12-24 all 82 screens were opened in Google Chrome by a program (French and Arabic, computer and phone size), straight from the server, not through nginx or Caddy; no person has looked at them on a real phone |
| Ubuntu 22.04 | Everything above was on 24.04 |

**The rule for every key and password:** it lives in `/etc/voyage.env` on your server and nowhere else.
Not in a chat, not in an e-mail, not in the repository (the repository is public).

How to read the steps: every grey block is typed on the server, over SSH, as your usual user. `sudo` asks for
your password. Words in CAPITALS inside a command are for you to replace.

---

## Step 1. What you need

1. A VPS with **Ubuntu 24.04** (22.04 also fits; step 5.1 differs there and says how), **2 GB of memory or more**,
   20 GB of disk or more, a fixed public IPv4 address, and SSH access with a user that may use `sudo`.
2. The two domains in your own DNS account: `brandhub.ma` and `brandhubos.cloud`.
3. **Your own public IP address**: the address your office or home connection shows to the internet. Once you
   are connected to the server over SSH, this prints it exactly as the server sees it:

   ```
   echo $SSH_CLIENT
   ```

   The first number group (for example `203.0.113.10`) is your address. Write it down.
4. An authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Aegis or similar): the
   back office asks for its 6-digit code at every sign-in.
5. The release: `brandhub-voyage-VERSION.zip` and `brandhub-voyage-VERSION.zip.sha256`
   (made in the repository with `npm run release`).

Node 22 and PostgreSQL 16 are installed in steps 4 and 5.

## Step 2. Mind the two names

The first word is the same on both. The domain is not.

| Name | Who it is for | Who can open it |
|---|---|---|
| `voyage.brandhub.ma` | the agencies: their daily application | everybody (they sign in) |
| `voyage.brandhubos.cloud` | you: the back office where agencies are created | **only your own IP address** |

If you type the wrong one you will think something is broken: the back office does not exist on
`voyage.brandhub.ma`, and an agency cannot sign in on `voyage.brandhubos.cloud`.

## Step 3. DNS

1. In the DNS of `brandhub.ma`, add: type **A**, name `voyage`, value = the server's IPv4 address.
2. In the DNS of `brandhubos.cloud`, add: type **A**, name `voyage`, value = the same address.
3. Do **not** add an AAAA (IPv6) record for these names. The rule that keeps the back office private compares
   exact addresses; with an IPv6 record your browser may arrive from an address you did not list.
4. If your DNS provider offers to "proxy" the name (Cloudflare's orange cloud), switch it **off** ("DNS only").
   Behind such a proxy the server sees the provider's address instead of yours and the back office locks you out.
5. Check from the server, a few minutes later. Both must print the server's address:

   ```
   getent hosts voyage.brandhub.ma
   getent hosts voyage.brandhubos.cloud
   ```

## Step 4. Prepare the server

1. Bring the system up to date and install the small tools:

   ```
   sudo apt update && sudo apt upgrade -y
   sudo apt install -y unzip curl openssl ufw
   ```

2. Firewall: only SSH and the web are open. The program's own port (8080) stays closed to the outside.

   ```
   sudo ufw allow OpenSSH
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   sudo ufw enable
   sudo ufw status
   ```

3. Node 22 (NodeSource's package):

   ```
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt install -y nodejs
   node --version
   ```

   The last line must print `v22.` followed by numbers. The service file expects Node at `/usr/bin/node`;
   `command -v node` must print exactly that.

## Step 5. PostgreSQL 16, the database and its user

1. Install PostgreSQL 16.

   Ubuntu 24.04:

   ```
   sudo apt install -y postgresql
   ```

   Ubuntu 22.04 (its own package is version 14, so PostgreSQL's repository is added first):

   ```
   sudo apt install -y postgresql-common
   sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh
   sudo apt install -y postgresql-16
   ```

   Check: `psql --version` must print `16.` followed by a number.

2. Choose the database password. This prints a long random one (letters and digits only, which keeps step 7
   simple). Keep the terminal open; you need it twice in the next minutes and then never again.

   ```
   openssl rand -hex 24
   ```

3. Create the user, the role the program switches to for each agency's work, and the database:

   ```
   sudo -u postgres psql
   ```

   You are now inside PostgreSQL (the prompt ends with `=#`). Type these lines one by one. `\password` asks
   for the password twice without showing it: paste the one from 5.2.

   ```
   CREATE ROLE voyage LOGIN;
   \password voyage
   CREATE ROLE voyage_tenant NOLOGIN;
   GRANT voyage_tenant TO voyage;
   CREATE DATABASE voyage OWNER voyage;
   \q
   ```

4. Check that the user can connect (it asks for the password; it must print `voyage`):

   ```
   psql -h 127.0.0.1 -U voyage -d voyage -c "select current_user"
   ```

The password goes into `/etc/voyage.env` in step 7 and nowhere else.

## Step 6. Install the program

1. Create the system user the program runs as (no password, cannot sign in):

   ```
   sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin voyage
   ```

2. Copy the two release files to the server. From **your own computer**, not the server:

   ```
   scp brandhub-voyage-VERSION.zip brandhub-voyage-VERSION.zip.sha256 YOUR-USER@SERVER-ADDRESS:~
   ```

3. On the server: check the file arrived whole, unpack it, put it in place.

   ```
   cd ~
   sha256sum -c brandhub-voyage-VERSION.zip.sha256
   unzip -q brandhub-voyage-VERSION.zip
   cat brandhub-voyage/VERSION
   sudo mkdir -p /opt/voyage
   sudo mv brandhub-voyage /opt/voyage/app
   sudo chown -R root:root /opt/voyage
   ```

   `sha256sum` must answer `OK`. `VERSION` must say `back office app: included`; a release that says
   `NOT INCLUDED` is a test release: do not install it.

4. Install the packages the program needs (five, listed in `package.json`, with what they need themselves).
   This step needs the internet. On the build machine it took a few seconds.

   ```
   cd /opt/voyage/app
   sudo npm install --omit=dev
   ```

   It must end with a line like `added 66 packages` and no line that starts with `npm error` or `npm ERR!`.
   If it complains about `package-lock.json`, run `sudo rm package-lock.json` and the same command again, and
   tell your engineer.

5. Install the command helper, the backup script and the service file:

   ```
   sudo install -m 755 /opt/voyage/app/server-config/voyage-cli.sh /usr/local/bin/voyage-cli
   sudo install -m 755 /opt/voyage/app/server-config/backup.sh /usr/local/bin/voyage-backup
   sudo cp /opt/voyage/app/server-config/voyage.service /etc/systemd/system/voyage.service
   sudo systemctl daemon-reload
   ```

Where things are from now on:

| Place | What | Replaced by an update? |
|---|---|---|
| `/opt/voyage/app` | the program | yes |
| `/etc/voyage.env` | your settings and secrets | **never** |
| `/var/lib/voyage/files` | files the agencies upload (passport scans, receipts) | **never** |
| the PostgreSQL database `voyage` | all the data | **never** (the program adds what a new version needs) |
| `/var/backups/voyage` | backups | **never** |

## Step 7. The settings file

1. Create it from the example and close it to everybody but root:

   ```
   sudo cp /opt/voyage/app/server-config/voyage.env.example /etc/voyage.env
   sudo chown root:root /etc/voyage.env
   sudo chmod 600 /etc/voyage.env
   ```

2. Make the one-time setup code for step 10 and the data key, and keep both on screen:

   ```
   openssl rand -hex 16
   node /opt/voyage/app/server.js make-data-key
   ```

   **Copy the data key into your password manager now.** Uploaded files, stored secrets and backups are encrypted
   with it. If this server is lost and you have no copy, no backup can be opened by anyone, you included.

3. Open the file (`sudo nano /etc/voyage.env`; save with Ctrl+O then Enter, leave with Ctrl+X) and change
   exactly four lines:

   | Line | Put |
   |---|---|
   | `DATABASE_URL=` | replace `PUT-THE-DATABASE-PASSWORD-HERE` with the password of step 5.2 |
   | `CONSOLE_ALLOWED_IPS=` | replace `203.0.113.10` with your own IP address (step 1.3). Several addresses: separate them with commas, no spaces |
   | `CONSOLE_SETUP_CODE=` | the code of 7.2 |
   | `DATA_KEY=` | the 64 characters of 7.2 (without `DATA_KEY=` twice). The program refuses to start without it |

   Leave every other line as it is. The file explains each one. No spaces around `=`, no quotes.

4. Close the terminal window that showed the password, the code and the key, or type `clear`.

## Step 8. First start

1. Start the program and make it start again by itself after a reboot:

   ```
   sudo systemctl enable --now voyage
   sudo systemctl status voyage --no-pager
   ```

   `status` must show `active (running)`.

2. Read the log:

   ```
   sudo journalctl -u voyage -n 60 --no-pager
   ```

   On the first start the program creates its tables by itself. On the build machine the log read:

   ```
   [migrate] applying 0001_platform_identity.sql
   ...one line per file...
   [migrate] 30 migration(s) applied
   {"level":30,...,"msg":"Server listening at http://127.0.0.1:8080"}
   [jobs] bookings.expire-options, visa.alerts
   ```

   The number of migrations is the one in `VERSION`; the `[jobs]` line names the work the program does by
   itself. After that, each line that starts with `{` is one request:
   `"statusCode":200` is a good answer, `"level":30` is information, `40` a warning, `50` an error.
   Add `-f` to the command to watch the log live (Ctrl+C to leave).

3. Ask the program whether it is alive and reaches its database:

   ```
   curl -s http://127.0.0.1:8080/healthz
   ```

   It must print `{"ok":true}`.

If it does not start, the log says why:

| The log says | Cause |
|---|---|
| `Missing environment variable DATABASE_URL` | `/etc/voyage.env` is missing or that line is empty |
| `password authentication failed for user "voyage"` | the password in `DATABASE_URL` is not the one of step 5 |
| `ECONNREFUSED 127.0.0.1:5432` | PostgreSQL is not running: `sudo systemctl start postgresql` |
| `EADDRINUSE` | another program uses port 8080 |
| `Cannot find package` | step 6.4 was skipped or failed |
| `Migration ... failed:` | stop here and send that line to your engineer. Nothing is half-done: each file is applied whole or not at all |
| nothing from the program in the log, and `systemctl status` shows `status=203/EXEC` | Node is not at `/usr/bin/node` (step 4.3) |
| the same with `status=217/USER` | the user `voyage` does not exist (step 6.1) |
| the same with `status=200/CHDIR` | `/opt/voyage/app` does not exist (step 6.3) |
| the same with `status=226/NAMESPACE` or another number above 200 | a protection setting in `voyage.service` does not fit your system (they were never run, see the top). Send the `status` output to your engineer |

## Step 9. Certificates and the web server in front

The program listens only inside the server (127.0.0.1:8080). A web server in front receives the visitors,
holds the https certificates and passes requests on. It also keeps the back office closed to every address but
yours. Choose **one** of the two paths. Path A is the simplest. Both names must already answer in DNS (step 3).

Neither path was run on the build machine (see the top). Each has a command that checks the file before it is
used: do not skip it.

### Path A: Caddy (certificates by themselves)

1. Install Caddy from its own repository (the lines of Caddy's documentation for Ubuntu; if one fails, take the
   current lines from `caddyserver.com/docs/install`):

   ```
   sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
   sudo apt update
   sudo apt install -y caddy
   ```

2. Put the file in place and write your IP address in it (replace `203.0.113.10`, one place):

   ```
   sudo cp /opt/voyage/app/server-config/Caddyfile /etc/caddy/Caddyfile
   sudo nano /etc/caddy/Caddyfile
   ```

3. Check the file, then load it:

   ```
   sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
   sudo systemctl reload caddy
   sudo journalctl -u caddy -n 40 --no-pager
   ```

   `validate` must end with `Valid configuration`. In the log, Caddy says for each name that it obtained a
   certificate; this takes up to a minute. If it cannot, the cause is almost always DNS (step 3) or the
   firewall (step 4.2).

### Path B: nginx and certbot

1. Install both:

   ```
   sudo apt install -y nginx certbot python3-certbot-nginx
   ```

2. Get one certificate per name. certbot asks for an e-mail address and for your agreement to Let's Encrypt's
   terms: those answers are yours. `certonly` means it fetches the certificate and does not rewrite any file.

   ```
   sudo certbot certonly --nginx -d voyage.brandhub.ma --deploy-hook "systemctl reload nginx"
   sudo certbot certonly --nginx -d voyage.brandhubos.cloud --deploy-hook "systemctl reload nginx"
   ```

3. Put the two files in place, write your IP address in the back office one (replace `203.0.113.10`, one place):

   ```
   sudo cp /opt/voyage/app/server-config/nginx-voyage.brandhub.ma.conf /etc/nginx/sites-available/voyage.brandhub.ma.conf
   sudo cp /opt/voyage/app/server-config/nginx-voyage.brandhubos.cloud.conf /etc/nginx/sites-available/voyage.brandhubos.cloud.conf
   sudo nano /etc/nginx/sites-available/voyage.brandhubos.cloud.conf
   sudo ln -s /etc/nginx/sites-available/voyage.brandhub.ma.conf /etc/nginx/sites-enabled/
   sudo ln -s /etc/nginx/sites-available/voyage.brandhubos.cloud.conf /etc/nginx/sites-enabled/
   ```

4. Check the files, then load them, then rehearse a renewal:

   ```
   sudo nginx -t
   sudo systemctl reload nginx
   sudo certbot renew --dry-run
   ```

   `nginx -t` must end with `test is successful`. If it names a line, stop and send the message to your engineer.

Do not replace the forwarding lines in these files with ones from a tutorial. The program believes the
visitor's address that the web server passes on; the usual tutorial line (`$proxy_add_x_forwarded_for`) lets a
visitor invent that address and walk past the back office rule. The files in this package pass on only what the
web server saw itself.

## Step 10. The back office: first visit

Do this from the connection whose IP address you put in step 7 and step 9.

1. Open `https://voyage.brandhubos.cloud`. With no administrator yet, the first screen asks for the **setup
   code** (step 7.2), your e-mail address, your name and a password of at least 10 characters.
2. Sign in with that e-mail address and password.
3. Link your authenticator app: the screen shows a QR code, you scan it with the app and type the 6-digit code
   the app shows. From now on every sign-in asks for a code.
4. Switch the setup code off again: open `/etc/voyage.env`, empty the line so it reads `CONSOLE_SETUP_CODE=`,
   then:

   ```
   sudo systemctl restart voyage
   ```

   (The code only works while no administrator exists, so it is already useless; an empty line is tidier.)

The command-line way, instead of the setup code or for a second administrator:

```
sudo voyage-cli create-admin YOU@EXAMPLE.COM "Your Name"
```

It prints a one-time password once. Sign in with it, then change it on your account page and link your
authenticator app: the back office asks for both, in that order, and answers nothing else until they are done.

## Step 11. The first agency

From the back office: open **Agences** (Agencies) in the menu and create an agency: a short name for
addresses made of small letters, digits and dashes, the agency's names, the owner's e-mail address and name.
The screen shows the owner's **one-time password once**. Give it to the owner yourself: the product sends no
e-mail (step 17). The screens are in French first; the language can be switched to English or Arabic.

The command-line way:

```
sudo voyage-cli create-agency atlas-voyages "Atlas Voyages" OWNER@EXAMPLE.COM "Owner Name"
```

It prints the owner's one-time password once. The owner signs in at `https://voyage.brandhub.ma` with the
e-mail address and that password, and is told to choose a new one.

All commands of the program: `sudo voyage-cli help`. The plain form, which `voyage-cli` wraps so that the
settings are read and nothing is written as root, is `node server.js <command>` in `/opt/voyage/app`.

## Step 12. The demonstration agency

`seed-demo` creates one fictional agency, "Al Manar Voyages (démonstration)", with suppliers, departures,
customers, bookings and payments, so that you can look around. All names in it are invented.

Load it. On a production server the program refuses unless you say it is on purpose, hence the first word:

```
sudo SEED_DEMO_ALLOW=1 voyage-cli seed-demo | tail -n 5
```

It works through about 200 requests (6 seconds on the build machine); `| tail -n 5` hides them and keeps the end.
The last lines are in French: `Propriétaire :` is the demonstration owner's e-mail address and
`Mot de passe à usage unique :` the one-time password, shown once. The line after them says that the four other
demonstration accounts also got a one-time password, which is not shown: the owner resets them in
Paramètres > Utilisateurs. If it stops instead, the last line says
which request was refused: send it to your engineer. Running it a second time changes nothing.

Removing it. **There is no command that removes one agency.** Two ways:

- **Before any real agency exists** (the recommended moment to try the demonstration): empty everything and
  start again. This erases the whole database, your back office administrator included.

  ```
  sudo systemctl stop voyage
  sudo -u postgres dropdb voyage
  sudo -u postgres createdb -O voyage voyage
  sudo rm -rf /var/lib/voyage/files
  sudo systemctl start voyage
  ```

  The program creates its tables again. Then redo step 10 (put a setup code back in `/etc/voyage.env` first,
  or use `create-admin`).
- **Once real agencies exist:** close the demonstration agency in the back office. Its users can no longer sign
  in. Its rows stay in the database.

## Step 13. Checks that prove it works

Do all of them. Each says what you must see.

1. On the server: `curl -s http://127.0.0.1:8080/healthz` prints `{"ok":true}`.
2. From your computer: `https://voyage.brandhub.ma/healthz` shows `{"ok":true}`, with a padlock (valid certificate).
3. `http://voyage.brandhub.ma` (no `s`) sends you to `https://`.
4. `https://voyage.brandhub.ma` shows the agencies' sign-in page, and the owner of step 11 can sign in.
5. `https://voyage.brandhubos.cloud` from your own connection shows the back office and you can sign in with
   your authenticator code.
6. **From a phone on mobile data, Wi-Fi switched off:** `https://voyage.brandhubos.cloud` must show
   **403 Forbidden** (that answer comes from the web server in front; the program behind it would answer 404).
   If the phone shows the back office sign-in page instead, the IP rule is not active: stop and correct step 9
   before anything else.
7. `https://voyage.brandhub.ma/console-api/auth/state` shows `{"error":{"code":"not_found",...}}`: the back
   office does not exist on the public name.
8. From your computer, `curl -m 5 http://SERVER-ADDRESS:8080/healthz` must **fail** (no answer). If it prints
   `{"ok":true}`, port 8080 is open to the world: check `HOST=127.0.0.1` in `/etc/voyage.env` and the firewall.
9. `sudo reboot`, wait a minute, then check 1 and 4 again: everything came back by itself.

## Step 14. Backups, and a restore drill

One backup is two files in `/var/backups/voyage`: `voyage-db-DATE.dump.enc` (the whole database) and
`voyage-files-DATE.tar.gz.enc` (the uploaded files), both encrypted with the `DATA_KEY` of `/etc/voyage.env` on
their way to the disk. They open only with that key. The script keeps 14 days and deletes older ones only after a
good backup.

1. Switch the nightly backup on (02:30, server time) and run one now:

   ```
   sudo install -d -o voyage -g voyage -m 750 /var/backups/voyage
   sudo cp /opt/voyage/app/server-config/voyage-backup.service /opt/voyage/app/server-config/voyage-backup.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now voyage-backup.timer
   sudo systemctl start voyage-backup
   sudo journalctl -u voyage-backup -n 20 --no-pager
   sudo ls -lh /var/backups/voyage
   ```

   The log must end with `[backup] done: ...`. Until an agency uploads its first file the log says
   `no uploaded-files folder yet` and there is only the `.dump.enc` file: that is normal.
   `systemctl list-timers voyage-backup.timer` shows the next run; `systemctl --failed` lists a backup that failed.

2. **These files sit on the same server. If the server is lost, they are lost with it.** Copy the newest pair
   somewhere else regularly (your computer, or a storage service you choose and open yourself):

   ```
   sudo cp /var/backups/voyage/voyage-db-DATE.dump.enc /var/backups/voyage/voyage-files-DATE.tar.gz.enc ~/
   sudo chown $USER ~/voyage-db-DATE.dump.enc ~/voyage-files-DATE.tar.gz.enc
   ```

   then, from your own computer: `scp 'YOUR-USER@SERVER-ADDRESS:~/voyage-*' .` and delete the two copies in
   your home folder on the server. Whoever has the copy but not the key reads nothing: never keep the two in one place.

3. **Restore drill** (do it once now, and again from time to time). It restores the newest dump into a second,
   empty database and never touches the live one. `pg_restore` and `psql` ask for the database password
   (it is in `/etc/voyage.env`).

   ```
   LATEST=$(sudo ls -t /var/backups/voyage | grep '^voyage-db-' | head -1); echo $LATEST
   sudo -u postgres createdb -O voyage voyage_restore_test
   sudo cat /var/backups/voyage/$LATEST | sudo voyage-cli open-file - - | pg_restore -h 127.0.0.1 -U voyage -d voyage_restore_test --no-owner --exit-on-error
   psql -h 127.0.0.1 -U voyage -d voyage_restore_test -c "select count(*) as agencies from agency" -c "select count(*) as migrations from schema_migration"
   sudo -u postgres dropdb voyage_restore_test
   ```

   `pg_restore` must print nothing. The two counts must be your number of agencies and the number of migrations
   in `VERSION`.

4. **A real restore** (the server was lost, or the data was damaged). On a new server do steps 1 to 7 first
   (same `/etc/voyage.env`, **the same `DATA_KEY` above all**), do **not** start the program, then:

   ```
   sudo systemctl stop voyage
   sudo -u postgres dropdb --if-exists voyage
   sudo -u postgres createdb -O voyage voyage
   sudo cat voyage-db-DATE.dump.enc | sudo voyage-cli open-file - - | pg_restore -h 127.0.0.1 -U voyage -d voyage --no-owner --exit-on-error
   sudo mkdir -p /var/lib/voyage/files
   sudo cat voyage-files-DATE.tar.gz.enc | sudo voyage-cli open-file - - | sudo tar -xz -C /var/lib/voyage/files
   sudo chown -R voyage:voyage /var/lib/voyage
   sudo systemctl enable --now voyage
   ```

   `dropdb` erases the database that is there: on the old server, only when you have decided to go back to the
   backup. Everything entered after that backup is gone.

   The role `voyage_tenant` of step 5.3 must exist **before** `pg_restore` runs: a dump restored into a
   PostgreSQL without it comes back with all its rows but without the rules that keep one agency's data from
   another. `--exit-on-error` stops such a restore at its first error, and the program refuses to start on a
   database in that state: its log says which role or rule is missing and what to run.

## Step 15. Updating to a new release

The settings file, the uploaded files, the database and the backups are never part of an update. Only
`/opt/voyage/app` is replaced. The agencies see the application stop for about a minute.

1. Copy the new zip and its `.sha256` to the server (step 6.2), then:

   ```
   cd ~
   sha256sum -c brandhub-voyage-VERSION.zip.sha256
   unzip -q brandhub-voyage-VERSION.zip
   cat brandhub-voyage/VERSION
   ```

2. Back up first, and check it ended well:

   ```
   sudo systemctl start voyage-backup
   sudo journalctl -u voyage-backup -n 5 --no-pager
   ```

3. Stop, replace, start. The previous program is kept beside the new one.

   ```
   sudo systemctl stop voyage
   sudo rm -rf /opt/voyage/app-previous
   sudo mv /opt/voyage/app /opt/voyage/app-previous
   sudo mv ~/brandhub-voyage /opt/voyage/app
   sudo chown -R root:root /opt/voyage/app
   cd /opt/voyage/app
   sudo npm install --omit=dev
   sudo systemctl start voyage
   sudo journalctl -u voyage -n 40 --no-pager
   curl -s http://127.0.0.1:8080/healthz
   ```

   The log shows `[migrate] applying ...` for whatever the new version adds to the database, then
   `Server listening`. The health line must print `{"ok":true}`.

4. If the new `voyage.env.example` has a setting your file does not have, add it. This prints the names that
   are only in the new example (nothing printed = nothing to add):

   ```
   sudo bash -c "comm -23 <(grep -o '^[A-Z_]*=' /opt/voyage/app/server-config/voyage.env.example | sort) <(grep -o '^[A-Z_]*=' /etc/voyage.env | sort)"
   ```

5. If the release notes say a server file changed (`voyage.service`, `backup.sh`, `voyage-cli.sh`), repeat
   step 6.5 for it and `sudo systemctl restart voyage`.

Going back to the previous program: a new version may have changed the database, and the old program does not
know those changes. So going back means: stop, put `app-previous` back as `app`, **and** do the real restore of
step 14.4 with the backup taken in 15.2. What was entered since the update is lost. Ask your engineer first.

## Step 16. When your IP address changes

The sign: the back office answers **403 Forbidden** from your usual place. SSH still works (this guide does not
limit SSH by address).

1. Connect over SSH and read your new address: `echo $SSH_CLIENT` (first number group).
2. Change it in **two** places:
   - `/etc/voyage.env`, line `CONSOLE_ALLOWED_IPS=`, then `sudo systemctl restart voyage`;
   - the web server: `/etc/caddy/Caddyfile` (line `@not_me not remote_ip ...`), then
     `sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile && sudo systemctl reload caddy`;
     or `/etc/nginx/sites-available/voyage.brandhubos.cloud.conf` (line `allow ...;`), then
     `sudo nginx -t && sudo systemctl reload nginx`.
3. Do check 6 of step 13 again.

If your address changes often, ask your internet provider for a fixed one. Listing several addresses works too
(commas in the settings file; spaces in the Caddy line; one `allow` line each in nginx).

## Step 17. What is NOT in this product yet

Checked in the program's code for this release, not assumed:

| Not there | What the product does instead | The account that would be yours to open, if you want it later |
|---|---|---|
| **Online card payment** | A card payment is typed in as a payment method, like cash or a cheque. No link to any bank or payment company | A merchant account with a payment provider |
| **WhatsApp or SMS sending** | WhatsApp numbers are kept on customers. Where a message is needed (a review link, made in Qualité, "Liens d’avis"), the program writes the text and a person copies it into WhatsApp or an SMS and sends it by hand. The traveller answers at `https://voyage.brandhub.ma/avis/…` without an account, and the reviews the agency publishes show at `https://voyage.brandhub.ma/agences/<the agency's short name>/avis`. The program itself sends nothing | A WhatsApp Business or SMS provider account |
| **A link to Nusuk** | Nusuk contract references are typed in by hand | The agencies' own Nusuk access stays theirs |
| **A link to a GDS** (Amadeus, Sabre, Travelport) | Flights and tickets are typed in | A GDS contract |
| **E-mail sending** | The server has **no e-mail setting at all** (there is no SMTP variable to fill): it never sends an e-mail. One-time passwords appear on screen and a person hands them over. There is no "forgot my password" e-mail: an agency's administrator, or you in the back office, sets a new one-time password | A sending e-mail account (SMTP), once the program can use one |
| **A limit on files per month, and an automatic step when a plan's period ends** | The plan's active users and active branches are real limits: adding one beyond the plan is refused with a clear sentence (what already exists is never switched off). Files per month are counted and shown to the agency and to you, never refused. When a period ends the agency keeps working with that plan's limits until you write the next period in the back office | none |
| **A copy of the backups outside the server, and an alert when the site is down** | Step 14.2 is by hand. Nothing watches the site | A storage place and a monitoring service of your choice |

Accounts that are yours today: the VPS, the DNS of the two domains, and (path B) the e-mail address you give
certbot. Nothing else is needed to run this release.

## Step 18. The encrypted volume (recommended, best before the first real agency)

What is already encrypted without this step: uploaded files, stored secrets, backups, and what a browser keeps for
working offline. What is not: the rows of the database, because PostgreSQL must read them to search and add up. This
step puts the database, the files, the backups and the settings file (which holds the data key) on one encrypted
volume. A disk that is copied, seized or thrown away then shows nothing.

**What it costs:** after every restart of the server the site stays down until you type the passphrase. The
passphrase is written nowhere on the server. If you lose it, the data is lost.

**What it does not do:** while the volume is open, someone who has broken into the running server can read its data.

1. Take a backup and copy it off the server first (step 14).
2. Install and create (20 is the size in GB: at least twice what you have, with room to grow):

   ```
   sudo apt install -y cryptsetup
   sudo install -m 755 /opt/voyage/app/server-config/voyage-volume.sh /usr/local/sbin/voyage-volume
   sudo voyage-volume create 20
   ```

3. Open the site, sign in, open a customer and a scan. Only then delete the clear copies left behind:

   ```
   sudo voyage-volume finish
   ```

4. After each restart: `sudo voyage-volume open`. To shut everything at once: `sudo voyage-volume close`.

Rehearsed on the build machine on 2026-12-23 with stand-ins for `cryptsetup` and `systemctl`: moving the data,
undoing after a failure, refusing to delete while the program does not answer, closing and opening. Run for real on
2026-12-24 on GitHub's Ubuntu 24.04 (`checks/server-and-volume.sh`): created, finished, closed, refused with a wrong
passphrase, opened again with the same data. A volume script taken before that day cannot create the volume: it stops
and undoes everything, because it copied the database before PostgreSQL had finished stopping. The script says so when
the server has swap: switch the swap off, since memory written there is in clear. With Docker the volume script does not apply: use a
server whose disk was encrypted when it was installed.

## Step 19. The command `voyage` on a computer

Opens the application in a window of its own from a terminal, and asks for the password each time. It needs Node 22 or
newer and Chrome, Edge, Brave or Chromium. The file is `launcher/voyage.mjs` in the release (`deploy/launcher` in the
repository). On each computer, once:

```
node voyage.mjs setup https://voyage.brandhub.ma
```

Then `voyage` opens it, and `voyage remove` takes the command and its browser profile away. Ctrl + Shift + L (Cmd +
Shift + L on a Mac) empties the screen at once. Alt + Space and Cmd + Space do the same only where the system does not
keep them for itself: Windows and macOS usually do. The command does not hide the program from somebody who examines
the computer. What protects the data is the password and the encryption. Run on
2026-12-24 on GitHub's Windows Server and macOS machines with their real Chrome; not tried on Windows 10 or 11 at home.

## Step 20. The one back office for HRI, Voyage and Mida

Another BrandHub server can see your agencies as accounts, open one, bill it, suspend it and let it back in. It never
receives their customers, bookings or money, and it can neither close an agency for good nor reset a password.

1. Make a key: `openssl rand -hex 32`.
2. Here, in `/etc/voyage.env`: `OS_BRIDGE_KEY=` the key, and `OS_BRIDGE_ALLOWED_IPS=` the other server's address when
   it has a fixed one. Then `sudo systemctl restart voyage`. Take the web server file of this release too (step 9): it
   lets `/os-api/` through.
3. On the other server: `MIDA_BRIDGE_VOYAGE_URL=https://voyage.brandhubos.cloud` and `MIDA_BRIDGE_VOYAGE_KEY=` the key.

Everything done through this door is in the platform journal under the name "BrandHub OS". To shut it, empty
`OS_BRIDGE_KEY` and restart. As of 2026-12-23 the released other side lists, suspends and lets back in; opening
and billing are written and tested for its repository, as a change that is not merged yet. Billing needs at least one plan: make it
first in Voyage's own back office (Plans). The contract is in `apps/server/src/modules/os-bridge/README.md`.

## Hosting with Docker instead (alternative to steps 4 to 9)

For a host who prefers containers. It needs the repository on the server, Docker and its compose plugin.

**Run on the build machine on 2026-12-14** with Docker 29.10 and Compose 5.8 (images `node:22-bookworm-slim`,
`postgres:16` at 16.16, `caddy:2` at 2.11.9): the image was built, the program, the database and Caddy were
started, and every line of this section was run, with Caddy making its own test certificates. The results are
in the table of "Read this first". Not run there: Caddy fetching real certificates, visitors arriving from the
internet, and the cron line of the nightly backup.

### Start

```
cd brandhub-voyage/deploy/docker
cp voyage.docker.env.example voyage.docker.env
chmod 600 voyage.docker.env
nano voyage.docker.env
docker compose --env-file voyage.docker.env --profile tls up -d --build
docker compose --env-file voyage.docker.env --profile tls ps
docker compose --env-file voyage.docker.env logs app --tail 60
```

In `voyage.docker.env`: a database password (`openssl rand -hex 24`), your IP address on **both** address
lines, a setup code, and a data key (`DATA_KEY=`, made with `openssl rand -hex 32`; copy it into your password
manager: without it nobody opens the files or the backups). `--profile tls` adds Caddy with certificates on ports 80 and 443; without it the program is
on `127.0.0.1:8080` only and you put your own web server in front (the files in `../server-config` work as they
are). The first start downloads the three images (about 1.1 GB) and builds the program: a few minutes. `ps`
must show `app` and `db` as `healthy`; the log shows `[migrate] ... applied`, then `Server listening`.

The program runs inside its container as the unprivileged user `node`; its own files are read-only for it. The
database is not reachable from outside Docker. Docker starts a container again by itself when it stops
(`restart: unless-stopped`): the program, stopped hard on the build machine, answered again within seconds. After
a reboot the same happens when Docker itself starts at boot (`sudo systemctl enable docker`; a reboot was not tried).

The database and the uploaded files live in the Docker volumes `voyage_voyage-db` and `voyage_voyage-files`,
Caddy's certificates in `voyage_caddy-data`: `docker compose down` keeps them; **`down -v` erases them all**.

Commands of the program:

```
docker compose --env-file voyage.docker.env exec app node server.js create-admin YOU@EXAMPLE.COM "Your Name"
docker compose --env-file voyage.docker.env exec app node server.js create-agency SHORT-NAME "Agency Name" OWNER@EXAMPLE.COM "Owner Name"
docker compose --env-file voyage.docker.env exec -e SEED_DEMO_ALLOW=1 app node server.js seed-demo
```

Steps 2, 3, 10 to 13, 16, 17, 19 and 20 apply, with the differences below.

### The back office rule, and when your address changes

Caddy lets in only the address(es) of `CONSOLE_PROXY_ALLOWED_IPS` (separated by spaces) and the program only
those of `CONSOLE_ALLOWED_IPS` (separated by commas): both lines hold your address. To change it (step 16, the
Docker way), edit both lines in `voyage.docker.env`, then run the `up -d` line of "Start" again: Docker makes the
two containers again with the new address and keeps the data.

Do check 6 of step 13 (a phone on mobile data must get **403 Forbidden**). If your own connection gets 403 too,
find out which address the containers see for you: open `https://voyage.brandhub.ma/healthz` from your
connection, then

```
docker compose --env-file voyage.docker.env logs app --tail 50 | grep -o '"remoteAddress":"[^"]*"' | grep -v '"127.0.0.1"' | tail -1
```

It must print your public address. If it prints an address that starts with `172.` or `10.` for a visitor from
outside, this Docker hides the visitors' addresses (rootless Docker and Docker Desktop are known to; neither was
tried): the rule then refuses everybody, you included. Use Docker's usual installation on Linux (the `docker-ce` packages, run as
root), or the installation without Docker. Never put a `172.` or `10.` address on the two lines to get in: it
would let everybody in. On the build machine this could only be watched from the machine itself, which the
containers saw as `172.18.0.1`; a visitor from outside was not tried.

### Backups and restore

`backup.sh` in this folder makes the same two encrypted files as step 14 (`voyage-db-DATE.dump.enc` and
`voyage-files-DATE.tar.gz.enc`) through the running containers, keeps 14 days and deletes older ones only after a
good backup. Once, then every night at 02:30:

```
sudo install -d -m 700 /var/backups/voyage
sudo /PATH/TO/brandhub-voyage/deploy/docker/backup.sh
echo '30 2 * * * root /PATH/TO/brandhub-voyage/deploy/docker/backup.sh >> /var/log/voyage-backup.log 2>&1' | sudo tee /etc/cron.d/voyage-backup
```

The run must end with `[backup] done: ...`. Step 14.2 applies as written: copy the newest pair off the server.

**Restore drill** (into a second, empty database; the live one is not touched). `pg_restore` must print
nothing; the two counts must be your number of agencies and the number of migrations in `VERSION`:

```
docker compose --env-file voyage.docker.env exec -T db createdb -U voyage voyage_restore_test
docker compose --env-file voyage.docker.env run --rm -T --no-deps app node server.js open-file - - < /var/backups/voyage/voyage-db-DATE.dump.enc | docker compose --env-file voyage.docker.env exec -T db pg_restore -U voyage -d voyage_restore_test --no-owner --exit-on-error
docker compose --env-file voyage.docker.env exec -T db psql -U voyage -d voyage_restore_test -c "select count(*) as agencies from agency" -c "select count(*) as migrations from schema_migration"
docker compose --env-file voyage.docker.env exec -T db dropdb -U voyage voyage_restore_test
```

**A real restore** (the server was lost, or the data was damaged). On a new server do "Start" up to `nano`
(the same settings, **the same `DATA_KEY` above all**), do **not** start the program, and begin at the third line
below (the first line with `open-file` builds the program's image first there: a few minutes). On the old server the
first two lines stop everything and erase the database and the uploaded files that are there: only when you
have decided to go back to the backup. Everything entered after that backup is gone.

```
docker compose --env-file voyage.docker.env --profile tls down
docker volume rm voyage_voyage-db voyage_voyage-files
docker compose --env-file voyage.docker.env up -d db
docker compose --env-file voyage.docker.env exec -T db psql -U voyage -d voyage -c "CREATE ROLE voyage_tenant NOLOGIN" -c "GRANT voyage_tenant TO voyage"
docker compose --env-file voyage.docker.env run --rm -T --no-deps app node server.js open-file - - < voyage-db-DATE.dump.enc | docker compose --env-file voyage.docker.env exec -T db pg_restore -U voyage -d voyage --no-owner --exit-on-error
docker compose --env-file voyage.docker.env run --rm -T --no-deps app node server.js open-file - - < voyage-files-DATE.tar.gz.enc | docker compose --env-file voyage.docker.env run --rm -T --no-deps --entrypoint tar app -xzf - -C /data
docker compose --env-file voyage.docker.env --profile tls up -d --build
```

Wait some seconds after `up -d db` before the next line (the new database needs them to come up). **The line
with `CREATE ROLE` is not optional.** A new, empty PostgreSQL does not have the role `voyage_tenant`; a dump
restored without it comes back with all its rows but without the rules that keep one agency's data from
another. `--exit-on-error` stops such a restore at its first error, and the program refuses to start on a
database in that state: its log then says which role or rule is missing and what to run.

### Updating

Back up first (`backup.sh`), then, in the repository's folder on the server:

```
git pull
cd deploy/docker
docker compose --env-file voyage.docker.env --profile tls up -d --build
docker compose --env-file voyage.docker.env logs app --tail 40
```

The new image is built while the old program keeps running; the agencies see a stop of some seconds when the
container is replaced. The log shows `[migrate] applying ...` for whatever the new version adds to the
database. If the new `voyage.docker.env.example` has a setting your file does not have, add it. Going back to
the previous version means the real restore above with the backup you just took, on the previous commit.
