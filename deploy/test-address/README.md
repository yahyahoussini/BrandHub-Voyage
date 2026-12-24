# A test address for BrandHub Voyage, in one command

This folder puts a **test copy** of BrandHub Voyage on your own server, at one https address such as
`https://test.voyage.brandhubos.cloud`, with the fictional demonstration agency loaded. Its purpose: open
every screen in a real browser, which no check could do so far, and prove the hosting path of
[docs/HOSTING.md](../../docs/HOSTING.md) on a real server before the real installation.

| File | What it is |
|---|---|
| `install.mjs` | the installer: one command, safe to run again |
| `remove.mjs` | takes the test copy off the server again |

Both are plain JavaScript (Node's standard library only): you can read every line they run.

## Read this first: what has been tried and what has not

**The installer has never run on a real server.** It was rehearsed on 2026-12-22 on one cloud machine
(Ubuntu 24.04.5, Node 22.24, PostgreSQL 16.16), which does not run systemd, has no public name and cannot
reach Let's Encrypt. A stand-in started the same programs systemd would start, with the same files.

| Rehearsed on that machine | Result |
|---|---|
| The whole installer on an empty machine, with the version of 2026-12-15 (commit `9f6770ff84b4`) | worked: database and its user, build from the public repository (about 1 minute; the build used about 800 MB of memory), `/opt/voyage/app`, settings, the program answering on `127.0.0.1:8080` as the user `voyage`, Caddy's file accepted by `caddy validate`, demonstration agency loaded |
| The version of 2026-12-23 (commit `4d99b8b09ec2`): fresh copy from the public repository, build, the settings the installer writes (with the server's data key, kept by a second run), start, demonstration agency | worked. The other lines of this table were not run again with it. The version it installs now (commit `031c0c329b9a`, 2026-12-24) has the same installer, settings and database; its release was built and run as a systemd service on GitHub's machine, not through this installer |
| The same command a second time | worked: database and password kept, program not built again, demonstration agency untouched |
| The installer cut off in the middle of the build, then run again | carried on to the end |
| With `--console-host` and `--console-ip` | worked: Caddy answers 403 on the back office name to another address, also with an invented `X-Forwarded-For`; the program itself answers 404 to an address that is not listed |
| Through Caddy with a certificate Caddy made itself (one added line, for the rehearsal only) | `/healthz` answered `{"ok":true}`; `http://` was sent to `https://`; the agencies' page came with its security headers; the back office did not exist on the test name (404); the demonstration owner signed in with the one-time password of the summary; the sign-in cookie was HttpOnly, Secure and SameSite |
| On a machine where Caddy was already installed with its own file | worked: one `import` line added to that file, a copy of the file kept, the page it served before still served |
| The refusals | each one stopped before changing anything: no address, a wrong name, one of the two real names, DNS not pointing to the server (10 invented DNS answers), port 80 taken by another program, a BrandHub Voyage the installer did not make, a database user `voyage` it did not make |
| `remove.mjs` | worked: service, program, database and roles, uploaded files, settings, system user and the Caddy lines gone; the Caddyfile that was there before put back |
| The installer's log and what it prints | the database password and the one-time password are in neither |
| `voyage.service`, and the optional file of `--plain-service`, read by `systemd-analyze verify` | no mistake found; rated 2.9 "OK", and 6.3 "MEDIUM" with `--plain-service` |

| NOT tried anywhere | What it means for you |
|---|---|
| A real VPS, real DNS, a real Let's Encrypt certificate | The first real run is yours. The installer checks the DNS before it changes anything and says plainly when the certificate does not come |
| systemd starting the program through this installer, and a reboot (`voyage.service` itself ran with its protections on GitHub's Ubuntu 24.04 on 2026-12-24) | If the program does not start and the message shows a line with `status=2xx`, run the same command again with `--plain-service` added and report the line: it matters for the real installation |
| The Node 22 lines of step 3 (NodeSource), Caddy's own package source, PostgreSQL's package source (used on Ubuntu 22.04 only) | That machine's network refuses these three sites. The lines are the ones their own documentation gives today. If Caddy's source does not answer, the installer takes Ubuntu's own Caddy package instead (this is the path that was rehearsed: Caddy 2.6.2) |
| PostgreSQL installed from nothing by the installer | The installer fetched and unpacked the package; its last set-up step could not finish on a machine without systemd and was finished by hand |
| A real firewall (`ufw`) that is switched on | The installer then opens ports 80 and 443 in it, before Caddy asks for the certificate. Against a stand-in that said "active" it sent exactly `ufw allow 80/tcp` and `ufw allow 443/tcp`; a real `ufw` was not there. It never switches a firewall on |
| Ubuntu 22.04, an ARM server | Everything above was on Ubuntu 24.04, x64. Choose Ubuntu 24.04 if you can |
| The screens in a real browser | That is what this test address is for |

## What you need

1. **A VPS with Ubuntu 24.04** (22.04 should also fit), **2 GB of memory or more**, 10 GB of disk free, a public
   IPv4 address, and SSH access as root or as a user that may use `sudo`. Take a server with no other website
   on it: the installer stops if another web server holds ports 80 and 443.
2. **A name you control.** `brandhubos.cloud` is yours, so `test.voyage.brandhubos.cloud` is a good one.
   Do not use `voyage.brandhub.ma` or `voyage.brandhubos.cloud`: those are for the real installation.
3. **Ports 80 and 443 open to the internet.** If your provider has a firewall page for the server, allow both
   there (TCP). Port 22 (SSH) stays as it is.

Nothing is bought or signed up for by the installer. One agreement is yours: Caddy gets the certificate from
Let's Encrypt, and using it means accepting the
[Let's Encrypt Subscriber Agreement](https://letsencrypt.org/repository/). The installer says so and asks
"Continue?" before it changes anything.

## Step 1. Point the name at the server (DNS)

In the DNS page of `brandhubos.cloud`, at the company where you manage that domain, add one record:

| Field | Value |
|---|---|
| Type | `A` |
| Name (host) | `test.voyage` |
| Value (points to) | the server's public IPv4 address |
| TTL | leave as proposed |

- Do not add an `AAAA` (IPv6) record for this name.
- If the provider offers to "proxy" the name (Cloudflare's orange cloud), switch that off ("DNS only").

A new record needs a few minutes. The installer checks it and tells you if it is not there yet.

## Step 2. Connect to the server

From your computer (replace the two words in capitals):

```
ssh YOUR-USER@SERVER-ADDRESS
```

## Step 3. Paste one command

Paste this as one line and press Enter. Replace `test.voyage.brandhubos.cloud` at the very end if you chose
another name.

```
sudo apt-get update && sudo apt-get install -y curl ca-certificates && curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh && sudo -E bash /tmp/nodesource_setup.sh && sudo apt-get install -y nodejs && curl -fsSL https://raw.githubusercontent.com/yahyahoussini/BrandHub-Voyage/claude/project-thread-umw0du/deploy/test-address/install.mjs -o voyage-test-install.mjs && sudo node voyage-test-install.mjs test.voyage.brandhubos.cloud
```

What that line does, in order: installs `curl`; installs Node 22 from NodeSource (the installer is written
in JavaScript, and the program needs Node anyway); downloads `install.mjs` from this repository; runs it.
If you are signed in as root and the server answers `sudo: command not found`, paste the same line without
the word `sudo` (five places).

The installer first shows its plan and checks the server **without changing anything**, then asks
`Continue?`. Type `yes`. It then works through nine steps and says what it does at each one. Plan for
5 to 10 minutes; dots mean it is working.

The same thing line by line, if you prefer:

```
sudo apt-get update && sudo apt-get install -y curl ca-certificates
curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh
sudo -E bash /tmp/nodesource_setup.sh
sudo apt-get install -y nodejs
curl -fsSL https://raw.githubusercontent.com/yahyahoussini/BrandHub-Voyage/claude/project-thread-umw0du/deploy/test-address/install.mjs -o voyage-test-install.mjs
sudo node voyage-test-install.mjs test.voyage.brandhubos.cloud
```

## Step 4. Open it

The installer ends with a summary. Then, from your own browser:

1. `https://test.voyage.brandhubos.cloud/healthz` must show `{"ok":true}`, with a padlock.
2. `https://test.voyage.brandhubos.cloud` shows the sign-in page. Sign in with the e-mail address and the
   **one-time password** of the summary. The application asks you to choose a new password at once.

The one-time password is shown once on screen. The same summary is kept in `/root/voyage-test-address.txt`
(readable by root only: `sudo cat /root/voyage-test-address.txt`). Delete that file once you have signed in.
**Never paste a password into a chat or an e-mail**, this one included.

All names, customers and amounts in the demonstration agency are invented.

## What the installer puts on the server

| Place | What |
|---|---|
| packages | `git`, PostgreSQL 16, Caddy (and Node 22 from step 3) |
| `/opt/voyage/app` | the program, built from commit `031c0c329b9a`, owned by root |
| `/etc/voyage.env` | its settings, readable by root only. The database password is made on the server and never shown |
| PostgreSQL database `voyage` | the data; its user `voyage` may create neither databases nor roles |
| system user `voyage` | what the program runs as: no password, cannot sign in |
| service `voyage` | starts the program, and again after a reboot |
| `/etc/caddy/Caddyfile` | https for the test name, with the forwarding lines of `deploy/server-config/Caddyfile` |
| `/usr/local/bin/voyage-cli` | the program's own commands (`sudo voyage-cli help`) |
| `/etc/voyage-test-install.json` | what the installer did, so that a second run and `remove.mjs` know |
| `/var/log/voyage-test-install.log` | every command it ran, with the answers (no password in it) |

How this differs from the real installation of docs/HOSTING.md, on purpose: the back office is not served
(see below), the demonstration agency is loaded, the nightly backup is not switched on, and the firewall is
left as it is.

## If it stops

It always says at which step and why, and running the same command again is safe. The usual cases:

| It says | What to do |
|---|---|
| `DNS has no A record for ... yet` | Step 1 is missing or too recent. Wait a few minutes, run it again |
| `... points to X, and this server is Y` | The record has another address, or the name is "proxied". Correct it, wait, run it again |
| `Port 80 is already used on this server by ...` | Another web server is there. Use a server without one |
| `This server has ... MB of memory` | Take a server with 2 GB or more |
| `Node 22 or newer is needed` | The first part of the line of step 3 did not run: paste the whole line again |
| `The program did not answer ... status=2xx` | Run it again with `--plain-service` at the end, and report the line |
| `https does not answer correctly yet` | The program is installed. The certificate did not come: check step 1 and that ports 80 and 443 are open at your provider. Caddy keeps trying by itself; run the installer again later to check |
| `the demonstration agency could NOT be loaded` | The program runs. Send the lines it shows to your engineer |

To see what the program says: `sudo journalctl -u voyage -n 60 --no-pager`. Caddy: `sudo journalctl -u caddy -n 40 --no-pager`.

## Optional: your back office on a second name

A test copy does not serve the back office: it answers on no name. To look at it too, add a second DNS
record (for example `office.test.voyage`, same address), find your own public IP address (once connected
over SSH, `echo $SSH_CLIENT` prints it first), and run the installer again with two more words:

```
sudo node voyage-test-install.mjs test.voyage.brandhubos.cloud --console-host office.test.voyage.brandhubos.cloud --console-ip YOUR-IP-ADDRESS
```

Only that address gets in; everybody else gets `403 Forbidden`. Then create your administrator (it prints
a one-time password once) and continue with step 10.2 of docs/HOSTING.md:

```
sudo voyage-cli create-admin YOU@EXAMPLE.COM "Your Name"
```

## Removing the test copy

```
curl -fsSL https://raw.githubusercontent.com/yahyahoussini/BrandHub-Voyage/claude/project-thread-umw0du/deploy/test-address/remove.mjs -o voyage-test-remove.mjs
sudo node voyage-test-remove.mjs test.voyage.brandhubos.cloud
```

It asks you to type `REMOVE`, then erases the program, the database `voyage` with everything in it, the
uploaded files and the settings, and puts Caddy's file back as it was. The packages stay. It refuses to
run on an installation that `install.mjs` did not make. Remove the test copy before you do the real
installation of docs/HOSTING.md on the same server: both use the same places.

## All options

`node install.mjs --help` and `node remove.mjs --help` print them.
