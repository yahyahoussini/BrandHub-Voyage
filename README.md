# BrandHub Voyage

One system for Moroccan travel agencies (agences de voyage): Umrah and Umrah services, organised trips abroad, à la carte trips for individuals, and single services such as a flight only.
It follows a sale from the first call to the return flight: customers and their families, departures with their price grid, the sale file, who sleeps with whom, payments and the cash desk, suppliers, commissions, visas and passports, and quality after the trip.

It has two sides, served by one program:

| Side | For whom | Address in production |
|---|---|---|
| The agencies' application | The staff of each agency | `https://voyage.brandhub.ma` |
| The back office | BrandHub only: agencies, plans, subscriptions, administrators | `https://voyage.brandhubos.cloud` |

Each agency's data is walled off inside the database itself. The back office never shows an agency's customer data.
The screens are in French, Arabic (right to left) and English.

## Where the build stands

**Read [docs/build/PROGRESS.md](docs/build/PROGRESS.md) before relying on anything.** It is updated with every push and says what is built, what was tested and how, the known defects, and what was never checked. On 2026-12-15, in short:

- Built and covered by automated tests: the server (every module), the agencies' screens, the back office, the hosting package.
- **Not checked yet:** the agencies' screens have never been opened in a real browser, and the system has never been installed on a real server. The hosting steps were rehearsed on the build machine only.
- Not built yet: anything that needs an outside account (online card payment, e-mail, WhatsApp or SMS sending, Nusuk and GDS links: the product works without them, a person does those steps by hand). The eight features the owner added on 2026-12-13 are built and tested: importing customers and a departure's traveller list from Excel; passports and photos (storage places, family hand-overs with their slip, the passport's strip read from its two typed lines or from a photo of the page, the traveller's photo cropped to the visa format); WhatsApp messages the system prepares and the agent sends by hand (missing papers, balance, meeting, programme, visa ready, in the agency's own wording); and the pilgrim's pack (groups and their guides, the programme day by day, badges, luggage tags and a booklet printed in French and Arabic, and a QR code that opens a page of the trip's contacts without any traveller's data); and the visa papers (e-visa files filed by passport number, alone or dropped by the group, printed together or downloaded as one zip, the file for Nusuk, the meningitis vaccine rule, travel insurance with its certificate, and visa centre appointments); and buses and seats (coaches for the whole trip or one stay, travellers placed by hand or family by family, seat numbers, and numbered bus lists printed in French and Arabic for drivers and guides); and departure day on the guide's phone (roll calls at the airport, in the bus and at the hotel with one tap per traveller, kept and sent again when the connection is weak; each traveller's room, seat, phones and passport; meetings with attendance; hand-overs of badges, tags and booklets; Nusuk permit slots); and the offline installable app (pages read while connected kept sealed on the device; new customers, sale files, their edits and payments with a provisional receipt taken without the internet and sent in order when it returns, the payment then getting the agency's legal number; clashes shown with both values; installable on a phone or computer).
- Built on the owner's request of 2026-12-14: a quick lock in both applications. Ctrl + Shift + L, the padlock in the top bar, or 10 minutes without keyboard or mouse (an agency setting) empty the screen, down to the product's name and the tab's title; the server refuses the session until the password is typed again. What it cannot hide (the browser's address bar and history, downloaded files) is listed in docs/build/PROGRESS.md, step 15: the computer's own lock stays the stronger protection.

## What is in this repository

```
apps/server     the program: REST API for both sides, PostgreSQL, timed jobs, command line
apps/web        the agencies' application (React)
apps/console    the back office (React)
apps/e2e        end-to-end journeys: the real screens against the real server
packages/ui     the shared screen kit (components, design tokens, the three languages)
packages/shared lists and types the server and the screens share
db/migrations   the database schema, one SQL file per change
deploy/         what a server needs: nginx and Caddy files, systemd units, backup script, Docker files
scripts/        the release maker
docs/           the documents listed at the end of this page
```

## Running it on your machine

You need **Node 22** and **PostgreSQL 16** listening on `127.0.0.1:5432`, with a role `voyage` (password `voyage`) that may create databases and roles. On a machine where you are the PostgreSQL superuser:

```
psql -c "CREATE ROLE voyage LOGIN PASSWORD 'voyage' CREATEDB CREATEROLE"
psql -c "CREATE DATABASE voyage_dev OWNER voyage"
```

This role and password are for development and tests on your own machine only. A real server gets its own user and a password you choose: see the hosting guide.

Then, from the repository folder (each `dev:` command stays running, so give each its own terminal):

```
npm install
export DATABASE_URL=postgres://voyage:voyage@127.0.0.1:5432/voyage_dev

npm run migrate        # creates the tables (34 migration files today)
npm run dev:server     # the program, on port 8080
npm run seed:demo      # optional: a fictional agency with customers, departures, sales and payments
npm run dev:web        # the agencies' application: http://localhost:5173
npm run dev:console    # the back office: http://localhost:5174
```

- `npm run seed:demo` needs the program running. It prints the demo owner's e-mail and a one-time password, which the application asks you to replace at first sign-in. All demo data is fictional.
- To enter the back office, create its first administrator, then sign in at `http://localhost:5174`, replace the one-time password and link an authenticator app:

  ```
  npm run cli -w @voyage/server -- create-admin you@example.test "Your Name"
  ```

- `npm run cli -w @voyage/server -- help` lists the other commands (`create-agency`, `migrate`, `serve`, `seed-demo`).
- In development the program listens on every network interface of your machine (`HOST` defaults to `0.0.0.0`). Set `HOST=127.0.0.1` if you are on a shared network.
- Uploaded files go to `var/data/`, which is not committed.

## Checking it

The tests need the same PostgreSQL role. They create and drop their own databases and do not touch `voyage_dev`.

```
npm run typecheck      # every workspace
npm test               # server, screen kit, agencies' screens, back office, end-to-end
npm run build          # the two applications and the server bundle
npm run release        # the release zip described in docs/HOSTING.md
```

To run one part only:

```
npm run test -w @voyage/server -- test/<file>.test.ts
npx vitest run --root apps/web test/<module>
```

After a database migration, run `npm run schema-doc` (with `DATABASE_URL` set to a migrated database) and commit `docs/SCHEMA.md` with it. A test fails while the two disagree.

## Hosting it

[docs/HOSTING.md](docs/HOSTING.md) gives the steps for your own server (Ubuntu, PostgreSQL, nginx or Caddy, systemd, backups, updates), and begins with two tables: what was tried and what was not.

To look at the screens first, [deploy/test-address](deploy/test-address/README.md) puts a test copy with the demonstration agency on a fresh server at one https address, in one command, and takes it off again. It has its own two tables: it was rehearsed, never run on a real server.
`npm run release` makes the zip those steps install.

Hosting, DNS, certificates and every outside account (payment provider, WhatsApp or SMS provider, Nusuk, GDS) are the owner's to set up. This repository prepares the files and the written steps; nothing in it signs up, pays or sends a message for you.

## This repository is public

Never commit a password, a key, a token or a real person's data. Settings live in environment variables (`.env` files are ignored by git), and every name, passport number and phone number in the tests and the demo data is invented.

## The documents

| Document | What it answers |
|---|---|
| [docs/build/PROGRESS.md](docs/build/PROGRESS.md) | What is built and tested, the percent, known defects, what comes next |
| [docs/HOSTING.md](docs/HOSTING.md) | How to put it on a server, back it up, restore it and update it |
| [docs/SCHEMA.md](docs/SCHEMA.md) | Every table and column of the database, written from the database itself |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Every design and scope decision, its reason, and how to overrule it |
| [docs/build/SCHEMA-AND-DECISIONS.md](docs/build/SCHEMA-AND-DECISIONS.md) | The research: how agencies work in Morocco, the law and tax the system follows, why the schema has this shape |
| [docs/ENGINEERING.md](docs/ENGINEERING.md) | The code rules every module follows |
| `apps/server/src/modules/<name>/README.md` | The endpoints and rule codes of one server module |
| `apps/web/src/modules/<name>/README.md` | The pages of one screen module |
| [CLAUDE.md](CLAUDE.md) | The instructions Claude follows when the owner types "continue" |
