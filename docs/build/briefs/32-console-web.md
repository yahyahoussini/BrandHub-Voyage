# Brief 32: the back office application (apps/console), served at voyage.brandhubos.cloud

BrandHub's own back office: the platform team creates agencies, follows subscriptions and plans, manages its administrators. Private: reachable only from allowed IP addresses, sign-in with password plus authenticator code (TOTP).

Read docs/build/briefs/WORKER-RULES.md (binding), docs/ENGINEERING.md, packages/ui/README.md (the kit: build from it), apps/web (the agencies' app: copy its structure, vite config, tsconfig, test style; do not edit it), then the server side you talk to:
- apps/server/src/core/console.ts — the sign-in endpoints that already exist and are tested: GET /console-api/auth/state, POST /auth/setup (first administrator, with the setup code), POST /auth/login (password, then TOTP), POST /auth/logout, GET /auth/me, POST /auth/totp/start and /auth/totp/enable, POST /auth/change-password. Read the code for the exact bodies, answers and error codes.
- apps/server/src/modules/console/ — agencies, plans, subscriptions, admins, audit log, stats, usage. Another engineer is finishing and testing this module right now from docs/build/briefs/09-console.md (read that brief: it lists every endpoint). Build the shell and sign-in first; build the pages from the module's source as it stands; before you finish, re-read its README.md and source and reconcile field names. Where the server is still missing something, leave the feature out and list it.
- apps/server/src/core/static.ts and core/config.ts — where the server looks for your build (consoleDir) and how the console host is served.

## Your files
apps/console/** only (package.json exists with the dependencies installed: react, react-router-dom, @tanstack/react-query, @voyage/ui, qrcode; you may add scripts to it but no dependency). No edits elsewhere.

## What to build
- Vite + React + TypeScript app like apps/web, API client from the kit with prefix `/console-api`, build into apps/console/dist. French is the source language, Arabic and English complete; language switch kept on the device.
- First run: when /auth/state says no administrator exists, the setup page (setup code, e-mail, name, password with the server's password rules shown).
- Sign-in: e-mail + password, then the 6-digit code when asked. An administrator without an authenticator, or told to enrol again, is taken to the enrolment page: QR code drawn with the `qrcode` package from the otpauth address the server gives, the secret shown as text for manual entry, confirmation by a code. A temporary password must be replaced before anything else. Errors in words (throttled, wrong code, address not allowed).
- Shell: header with the BrandHub mark and "Back office" label so nobody confuses it with the agencies' app, navigation, sign-out, robots noindex meta.
- Pages: Overview (the /stats numbers as KPI tiles and the two lists); Agencies (search, status filter, create with the one-time owner password shown once with a copy button and a clear warning that it will not be shown again, detail with identity edit, users, usage against plan limits, subscription history, journal lines, suspend / reactivate / close each with a reason and a confirmation that says what happens, reset owner password); Plans (list, create, edit, deactivate); Subscriptions (ending soon, filters, new period for an agency, edit); Administrators (list, create with one-time password, deactivate / reactivate, reset authenticator, reset password; the rules "never yourself, never the last one" shown in words); Journal (filters).
- Same standard as the agencies' screens: loading / empty / error states, 360px to desktop, right-to-left, confirmations, field errors under fields, every server rule code translated.

## Checks (from /home/user/brandhub-voyage)
- npm run typecheck -w @voyage/console
- npx vitest run --root apps/console   (jsdom, @testing-library/react and user-event are installed; `// @vitest-environment jsdom` at the top; answer fetch with responses shaped like the server's; test sign-in with TOTP, enrolment, agency creation showing the one-time password once, suspend with reason, last-admin rule shown)
- cd apps/console && npx vite build   (into apps/console/dist)
- If the server module's tests pass by then: start the built server (apps/server: `node build.mjs` writes to dist/, so build into a private folder instead: `npx esbuild src/main.ts --bundle --platform=node --format=esm --target=node22 --packages=external --alias:@voyage/shared=../../packages/shared/src/index.ts --outfile=/tmp/voyage-console-check/server.js`) against a throwaway database you create and drop, with CONSOLE_HOST set, and fetch the console index page and /console-api/auth/state through it with the right Host header. Stop it by pid.

Work can be cut off at any moment: shell + sign-in + enrolment first, then Agencies, then the rest, each finished with its test before the next.
Report under 350 words: pages built, exact last lines of the checks, "Not built", server disagreements found.
