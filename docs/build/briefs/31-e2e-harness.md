# Brief 31: the real application driven end to end without a browser

No browser can be installed on this machine. So that the screens can still be seen working against the real server, build a harness that mounts the real agencies' application (apps/web/src) in jsdom and wires its `fetch` to the real Fastify server running in-process on a real test database.

Read docs/build/briefs/WORKER-RULES.md (binding), docs/ENGINEERING.md, apps/web/README.md, packages/ui/README.md, apps/server/test/helpers.ts and global-setup.ts, apps/web/test/shell.test.tsx.

## Your files
A new workspace folder `apps/e2e/` only (package.json with name @voyage/e2e, private, scripts `test: vitest run` and `typecheck: tsc -p tsconfig.json`; no dependencies of its own: vitest, jsdom, @testing-library/react, @testing-library/user-event, react, pg and the rest are already installed at the repository root and resolve from there; do not run npm install). You may not edit apps/web, apps/server or packages.

## What to build
- `vitest.config.ts`: environment jsdom, the same aliases apps/web/vite.config.ts uses, the React plugin, CSS imports tolerated, `globalSetup` reusing apps/server/test/global-setup.ts (it creates a throwaway database, applies every migration, and drops it afterwards), tests run in one worker in sequence.
- `src/harness.ts`:
  - `startServer()` builds the real app (apps/server/src/app.ts) once.
  - a `fetch` replacement installed on globalThis: requests to `/api/...` go to `app.inject` with method, headers and body carried over; a cookie jar keeps the session cookie between calls the way a browser would; file uploads and downloads work (Blob/ArrayBuffer bodies); everything else is refused loudly.
  - `createAgency()` / `signInAs(role)` using the server's test helpers to create a fresh agency with users of given standard roles.
  - `openApp(path)` renders the real application root (apps/web/src/App.tsx with its real router, providers and discovered modules) at an address and returns testing-library queries plus `user` (user-event) and helpers `goto(path)`, `currentPath()`.
  - helpers to wait for the shell to settle, to pick the language, and to read toasts.
  - whatever jsdom lacks and the application needs (matchMedia, ResizeObserver, scrollTo, IntersectionObserver, URL.createObjectURL, dialog element methods) provided in a setup file.
- `test/shell.e2e.test.tsx`, proving the harness with what exists today: wrong password is refused in words; sign-in lands on the home page; the navigation shows only what the role may open; language switch to Arabic turns the document right-to-left and survives a reload; profile change is saved; sign-out returns to the sign-in page; a forced password change blocks everything until done; a suspended agency sees the explanation page.
- `test/journey.e2e.test.tsx`: screen modules are being written by other engineers right now under apps/web/src/modules/ (settings, crm, catalogue, departures, bookings, money). Near the end of your work, look at which exist and type-check, and write journeys through the ones that do, driving the real pages by their visible labels (French): create a customer; create a supplier and a hotel; create a departure with a price grid; create a booking on it; collect a cash payment. A journey whose screen is missing or still broken is written as `it.todo` with one line saying why, never as a passing test. Do not edit their files: report what you found broken (page, what you did, what happened, the request and answer if it is a server disagreement).
- `README.md`: how to run, how to write a journey, known limits (jsdom has no layout: nothing here proves how a page looks).

Checks: cd /home/user/brandhub-voyage/apps/e2e && npx tsc -p tsconfig.json && npx vitest run
Work can be cut off at any moment: harness and shell tests first, journeys last.
Report under 350 words as rule 11 says: what the harness covers, exact last lines of the run, each journey's result, every defect found in screens or server with enough detail to fix it.
