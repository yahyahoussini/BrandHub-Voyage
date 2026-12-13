# BrandHub Voyage: instructions for Claude

BrandHub Voyage is one system for Moroccan travel agencies (agences de voyage): Umrah and Umrah services, organised trips abroad, à la carte trips for individuals, and single services such as flight only, with rooming ("who sleeps with whom"), payments and cash desk, suppliers, commissions, visa follow-up and quality. It is a production product, not a demo or an MVP.

## When the owner types "continue"

"continue" means: resume the build where it stopped, without asking questions first.

1. Read docs/build/PROGRESS.md. Its "Next steps" list is the plan, in order; take the first open step.
   The owner set the order of steps 7 to 14 on 2026-12-13 (day-one agency needs first, the offline app last). Keep that order unless the owner changes it.
2. Read docs/ENGINEERING.md (the code contract everyone follows) and, for background, docs/build/SCHEMA-AND-DECISIONS.md (how agencies work in Morocco, the 75-table schema, and every design decision with its reason).
3. Work on the branch `claude/project-thread-umw0du`. Commit and push there after each finished, tested step. Do not open a pull request unless the owner asks.
4. After each finished step, update docs/build/PROGRESS.md (what was done, the new percent, the next step) in the same push, so the next session, on any account, can carry on.

The owner has left design and scope decisions to Claude ("allow you decide all"). Decide, then record the decision and its reason in docs/build/PROGRESS.md under "Decisions made during the build", so the owner can overrule it.

## Rules

- Production standard: complete behaviour, validation, permission checks, an audit line on every state change, real tests, three languages (French, Arabic right to left, English). No placeholders, no TODO, no "coming soon".
- This repository is public. Never commit passwords, keys, tokens or real people's data. Test and demo data is fictional.
- Hosting, DNS, certificates and any outside account (payment provider, WhatsApp or SMS provider, Nusuk, GDS) are the owner's to set up. Prepare files and written steps; do not sign up, pay or send messages on their behalf.
- Targets: the agencies' application at https://voyage.brandhub.ma and BrandHub's own back office at https://voyage.brandhubos.cloud. One server process serves both host names (see docs/HOSTING.md and deploy/).

## Running the checks

Needs Node 22 and PostgreSQL 16 on 127.0.0.1:5432 with a role `voyage` (password `voyage`, CREATEDB CREATEROLE). The tests create and drop their own database.

```
npm install
npm run typecheck                                  # every workspace
npm test                                           # server, ui, web, console, e2e
npx vitest run --root apps/web test/<module>       # one screen module
npm run test -w @voyage/server -- test/<file>.test.ts
npm run build                                      # web + console + server bundle
npm run release                                    # the release zip described in docs/HOSTING.md
```

## Where things are

- docs/build/PROGRESS.md: what is built and tested, the percent, known defects, next steps.
- docs/build/SCHEMA-AND-DECISIONS.md: the research, the schema and the decisions.
- docs/build/briefs/: the work briefs each part was built from (WORKER-RULES.md first, 20-screens-common.md for screens). Useful when a part needs finishing or fixing.
- Each server module (apps/server/src/modules/<name>/README.md) and each screen module (apps/web/src/modules/<name>/README.md) documents its endpoints, rule codes and pages.
