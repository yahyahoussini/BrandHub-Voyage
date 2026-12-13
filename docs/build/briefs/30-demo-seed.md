# Brief 30: demo data loaded through the real API (and proof that the modules fit together)

Read docs/build/briefs/WORKER-RULES.md (binding), docs/ENGINEERING.md, then the README.md of every finished server module:
settings, files, crm, catalogue, departures, bookings, money (apps/server/src/modules/<name>/README.md), and their source when a README is unclear.

## What to build
`apps/server/src/seed/demo.ts` exporting `seedDemo(log: (line: string) => void): Promise<void>` (already called by `npm run seed:demo`, see apps/server/src/cli-commands.ts) and `apps/server/test/seed.test.ts`.

The seed creates one fictional agency and fills it by calling the real endpoints, never by writing rows itself (the only direct database work allowed: `provisionAgency` from domain/provision.ts to create the agency and its owner, and reading back). Build the Fastify app in-process (`buildApp` in src/app.ts, the way apps/server/test/helpers.ts does), sign in as the owner through POST /api/auth/login, keep the session cookie, and send every request with app.inject, the CSRF header and an Idempotency-Key where the endpoint takes one. Any answer that is not 2xx stops the seed with the address, the body sent and the answer received: a refused request means two modules disagree, which is exactly what this seed is there to find.

Content (all fictional; Moroccan-sounding names, example.test e-mail addresses, phone numbers in the 06 00 00 00 xx range, made-up passport and CIN numbers):
- Agency "Al Manar Voyages (démonstration)", slug `demo`, Casablanca head office and a Rabat branch; four users beside the owner with different standard roles.
- Suppliers (an airline, a Saudi Umrah operator, two Makkah hotels, one Madinah hotel, an Istanbul ground handler, a transport company), hotels, services, one contract.
- Departures: an Umrah departure about 10 weeks from today (two tiers, stays in Madinah then Makkah, group flights, price grid by occupancy quad/triple/double/single with child prices, extras, room inventory, staff), a second Umrah departure further out and still a draft, an organised trip to Istanbul.
- Customers: about 40 persons including families (spouses, parents and children, a mahram relation), with passports (a few expiring too early, one missing), two organisations, six leads in different states.
- Bookings: about 14 files across the five kinds of sale (umrah package on the departure, organised trip, à la carte, single service such as flight only, umrah service only) in every state: quote, option, confirmed, cancelled with a fee, completed where the rules allow.
- Money: payment plans, receipts in cash (with stamp duty), cheque, LCN, bank transfer and card; one bounced cheque; a bank deposit; a refund paid; an open cash session with movements and one closed with a small variance; three expenses; two invoices and a credit note.
The seed is safe to run twice: if the agency `demo` exists it says so and stops without changing anything. It prints a short summary and, once, the owner's e-mail and one-time password. It refuses to run when NODE_ENV=production unless SEED_DEMO_ALLOW=1.

Structure the file so later modules (rooming, visa, quality, finance, commissions) can add their own section: one function per area, called in order from seedDemo, each receiving the shared context (client, ids created so far).

## Test
apps/server/test/seed.test.ts runs seedDemo on the test database and checks: it finishes; row counts per area; every booking's balance view is consistent (total − paid = due); the cash session's expected amount equals float + movements; a second run changes nothing.

## Findings are the most valuable output
When a module refuses something the brief asked for, or two modules disagree (a field name, a state, a rule), do not edit them: work around it in the seed if you can, and list each case precisely in your report (endpoint, what you sent, what came back, what you think is wrong).

Checks: cd /home/user/brandhub-voyage/apps/server && npx tsc -p tsconfig.json && npx vitest run test/seed
Report under 350 words as rule 11 says.
