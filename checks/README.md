# Checks on real machines

What the test suites cannot prove, because they run without a browser, on one Linux machine, without systemd: these
checks run on GitHub's own machines, which are deleted afterwards. Started by hand: **Actions > Real checks > Run
workflow** (`.github/workflows/real-checks.yml`).

| Check | Where | What it proves |
|---|---|---|
| `screens.spec.mjs` | Google Chrome on Ubuntu | every address of the agency application and of the back office, in French and Arabic, at 1366 × 768 and as a 390 × 844 phone: no script error, no refused request, no blank page, the right language and direction, nothing wider than the screen. One picture each. It reads the sources and fails when a screen is missing from `lib/screens.mjs` |
| `journeys.spec.mjs` | the same | the password at each launch and the quick lock; a customer, a sale, its confirmation, the cash desk, a payment and its receipt as a PDF; then a reload and a payment without the network, sent once when it returns |
| `voyage-command.mjs` | Windows and macOS | the command `voyage`: set up, typed in a terminal, opened in the real browser, opened again, removed |
| `server-and-volume.sh` | Ubuntu 24.04 | the program as a systemd service with the protections of `voyage.service`, the backup service, then the encrypted volume: created, `finish`, closed, a wrong passphrase, opened again, with the same counts |

`lib/world.mjs` starts the release on an empty database with the demonstration agency and adds the few records some
screens need. Every person is invented. Passwords and keys are made for one run and never printed, because the log and
the pictures of a public repository can be read by others.

**Not proved here:** a real phone (Chrome only takes its size and touch), a real printer, Safari and Firefox, Windows 10 or 11 at
home (GitHub's is Windows Server), a restart of the server, and the internet side (DNS, certificates).

On a computer with Google Chrome and PostgreSQL 16, from the repository:

```
npm run release -- --no-archive --release-dir /tmp/voyage-release
(cd /tmp/voyage-release/brandhub-voyage && npm ci --omit=dev)
cd checks && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci
RELEASE_DIR=/tmp/voyage-release/brandhub-voyage DATABASE_URL=postgres://… npx playwright test
```

`node checks/voyage-command.mjs` needs nothing else. `server-and-volume.sh` is for a machine that is thrown away.
