# Rules for this job

You are one of about ten engineers working AT THE SAME TIME in the same working tree: /home/user/brandhub-voyage
(BrandHub Voyage: one system for Moroccan travel agencies — Umrah, organised trips, à la carte, single services).
Read these rules fully, then read docs/ENGINEERING.md in the repository (the contract everyone follows), then the files your brief names.

1. Your files are only the folders and files named in your brief. Never edit: apps/server/src/core, apps/server/src/domain,
   apps/server/src/modules/index.ts, apps/server/src/app.ts, apps/server/src/main.ts, packages/shared, apps/server/test/helpers.ts,
   apps/server/test/global-setup.ts, any existing file in db/migrations, docs/ENGINEERING.md, root config files, package.json files
   you were not told to own, or any other module's folder. If something there is wrong or missing, work around it inside your own
   files and say so in your final report.
2. No git command that changes anything (no add, commit, stash, checkout, reset, restore, clean, push). Reading (git status/diff/log) is fine.
3. No `npm install`, `npm update`, `npx <package not installed>`, no new dependencies. Everything you need is already installed.
4. Processes: if you start a server or watcher, stop it by its own pid before you finish. Never stop a process you did not start.
   Do not touch the PostgreSQL service or the `voyage_dev` database. Tests create and drop their own database.
5. Tests: run only your own files:  cd /home/user/brandhub-voyage/apps/server && npx vitest run test/<your-prefix>
   Type check:  cd /home/user/brandhub-voyage/apps/server && npx tsc -p tsconfig.json
   Other modules are being written right now, so type errors in files outside your brief are not yours: ignore them, fix only your own.
   If a test run fails in global setup because of someone else's half-written migration, wait 30 seconds and run again.
6. You have no user to talk to. Never call any mcp__hearthbot__ tool, never send a message to anyone, do not use browser tools,
   web search, web fetch or memory tools. Everything you need is in the repository. Make design decisions yourself inside your brief
   and list the notable ones in your report.
7. The repository is public: no secrets, no real people's data. Test and example data is fictional (Moroccan-sounding names are fine).
8. Do not read or write anything under /mnt/project-files.
9. Standard: production. Complete behaviour, input validation, permission checks, an audit line on every state change, real tests.
   No placeholders, no TODO comments, no dead code, no endpoints that answer "not implemented". If you cannot finish something,
   leave it out cleanly and list it under "Not built" in your report.
10. Server modules: also write README.md in your module folder: one line per endpoint (method, address, permission, body fields,
    what it answers) and the list of your ruleViolation codes with their meaning. The screens will be built from it, so be exact.
11. Your final message is your report to the lead engineer, under 350 words:
    (a) what you built, (b) the exact last summary lines of your vitest run and whether tsc is clean for your files,
    (c) any migration file you added, (d) decisions worth knowing, (e) "Not built", (f) problems you found in shared code.

## Added 00:25 UTC
- About thirteen engineers work at the same time now. Tests may run slower than usual: a timeout that disappears on a second run is the machine, not your code.
- Never run `npm run build` (it writes to shared dist folders several engineers would overwrite). To prove a browser app builds, build into a private folder:
  cd /home/user/brandhub-voyage/apps/web && npx vite build --outDir /tmp/voyage-build-<your module id> --emptyOutDir
  Only the engineer whose brief owns a dist folder writes to it.
- apps/server/src/domain/clock.ts now gives `agencyToday(db, agencyId)` and `agencyClock`: use it for "today" (the agency's day, not the server's).
- `zDate` (core/http) now refuses days that do not exist. GET /api/auth/me now answers `user.phone` and `agency.timezone`.
- Migration numbers taken so far: 0001–0013, 0101, 0104, 0105, 0107, 0109, 0160, 0161. A new one takes 01NN with your brief number NN (e.g. brief 07 → 0107x is taken by rooming, so visa uses 0170; quality 0180; dashboard 0181; commissions 0162; finance 0163; console 0190).

## Added 16:10 UTC Dec 13
- Four engineers work at the same time now, each on screens (apps/web) only. The server is finished and tested: do not edit apps/server at all; if an endpoint lacks something, leave the feature out and report it.
- Never run `npm run build`; build into a private folder as described above.
- Work in small, complete steps: the machine's usage budget can cut you off at any moment, and a half-written page with a broken type check is worse than one page fewer.
