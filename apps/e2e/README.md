# @voyage/e2e: the real application, driven end to end without a browser

No browser runs here. The agencies' application (`apps/web/src/App.tsx`: its real router, providers and every
module found under `apps/web/src/modules/`) is drawn in jsdom, and its `fetch` is answered by the real server
(`apps/server/src/app.ts`) in the same process, on a database the run creates, migrates and drops. Nothing is
mocked between a click and a row in PostgreSQL: a test types into the real form, the real route validates it, the
real SQL runs, and the screen shows what the server answered.

```
cd apps/e2e
npx vitest run                       # everything (needs PostgreSQL as for the server tests)
npx vitest run test/shell            # one file
npx vitest run -t "cash payment"     # one test
npx tsc -p tsconfig.json             # types (also checks the web and server files the harness imports)
```

| File | What it is |
|---|---|
| `src/harness.ts` | what a test imports: server, agencies and users, `openApp`, waiting, language, toasts |
| `src/network.ts` | the `fetch` the page gets, the request log, "network idle" |
| `src/browser.ts` | what jsdom lacks, and what leaves the page (downloads, prints, windows opened) |
| `src/setup.ts` | installs the above before each file; a new browser profile before each test |
| `src/global-setup.ts` | the server's own global setup (throwaway database), with a retry on the final drop |
| `test/harness.e2e.test.tsx` | the harness checked against itself: files both ways, cookies, refusals, cancelled requests |
| `test/shell.e2e.test.tsx` | sign-in and out, navigation by role, language, profile, forced password change, suspended agency |
| `test/journey.e2e.test.tsx` | the daily work through the module screens |
| `test/followup.e2e.test.tsx` | the screens that follow the work up: customer balances, tasks handed to a colleague, visas by departure, commissions to settle, supplier ratings, the journal's words |
| `test/reviews.e2e.test.tsx` | the review path: the agent makes a link, the traveller answers without an account, the link works once, the agency replies and publishes, the public page shows it; an unknown link or agency says "not found" and the rest of the application still asks for sign-in |
| `test/passports.e2e.test.tsx` | passports and photos: a passport typed from its strip is stored on the person; a family's passports are received on a shelf in one hand-over, one is moved to the safe, the slip names the booking file; the traveller's photo is kept on the person, shown on the file and deleted |
| `test/messages.e2e.test.tsx` | WhatsApp messages: from a customer's record to the prepared message, corrected and opened, the opening recorded with the text as it left; the departure's list, where a traveller without a number is reached through the customer of the file; the agency's own wording, refused with an unknown value, then used by the file's balance reminder |
| `test/import.e2e.test.tsx` | importing a list from Excel: a departure's traveller list becomes people and one quote file per family, and sent twice books nobody twice; a customer list completes the record of a known person; an old `.xls` is refused in words and nothing of it is kept |

## How it holds together

- **One worker, in sequence.** The server, the database pool and jsdom live in one process; tests share the
  database but never an agency: `createAgency()` makes a fresh one each time.
- **`fetch`** (`src/network.ts`): a request to this origin's `/api/…` goes to `app.inject` with its method,
  headers and body (text, `Blob`/`File`, `ArrayBuffer`, typed array). Cookies are kept by jsdom's own cookie jar,
  so the session cookie is HttpOnly for the page, follows `Path` and `Max-Age`, and disappears at sign-out.
  A download comes back as a `Blob`. Any other address (another origin, `/console-api`, a static file), a
  `FormData` or streamed body, or a redirect is **refused, and fails the test that caused it** even if the page
  swallowed the error.
- **A page load** (`openApp`, `reload`): every browser-side module is evaluated again, so the query cache, the
  router and the API client start from nothing, while cookies, `localStorage` and the address stay. That is what
  the reload button does.
- **Every test starts with a new browser profile**: no cookie, empty storage, French preferred
  (`setBrowserLanguages` changes that), address `/`.
- **On failure** the test's requests and the server's answers are printed: that is the evidence to quote when a
  screen and the server disagree.

## Writing a journey

```tsx
import { expect, it } from 'vitest';
import { field, findToast, openApp, refusedByServer, signInAs } from '../src/harness';

it('creates a hotel', async () => {
  const { agency } = await signInAs('owner');          // fresh agency, browser signed in as its owner
  const app = await openApp('/hotels');                // type an address
  await app.user.click(await app.findByRole('link', { name: 'Nouvel hôtel' }));
  await app.user.type(field(app, 'Nom'), 'Hôtel Al Safwa');           // by visible label, without the "*"
  await app.user.selectOptions(field(app, 'Ville'), 'Makkah');
  await app.user.click(app.getByRole('button', { name: 'Enregistrer' }));
  await findToast('Création effectuée');
  await app.settle();
  expect(refusedByServer()).toEqual([]);               // the server said yes to everything the page asked
  expect(await agency.tenant((db) => db.scalar('SELECT count(*)::int FROM hotel WHERE name = $1', ['Hôtel Al Safwa']))).toBe(1);
});
```

Rules of a journey:

1. **Drive what a person sees**: `findByRole`, `findByText`, `field(app, 'Libellé')`, in French. Never call a
   component, a hook or the API client to get past a screen.
2. **Wait for what you expect** (`findBy…`, `findToast`, `app.settle()`), never for a duration. Updates arrive
   when the server answers, as in a browser.
3. **Prove the result where it lives**: on the screen after a `reload()`, and in the database through
   `agency.tenant(…)`.
4. **Prepare with fixtures only what the journey is not about** (`makeDeparture`, `makeBooking`, `makePerson`
   from the server's test helpers, re-exported by the harness).
5. **A screen that is missing or broken is `it.todo('what: why')`**, with the page, the action, what happened and
   the request and answer reported to its owner. A journey is never bent until it passes.
6. **Amounts are written with unbreakable spaces.** `getByText('17 700,00 DH')` finds them (text is compared with
   spaces normalised); a role's `name` is compared as it is, so give it a pattern (`spaced('Encaisser 5 012,50 DH')`
   in `test/journey.e2e.test.tsx`), and pick a list's line by its words with `choose(app, 'Chambre payée', '…')`.

The journeys written so far, each on a fresh agency:

| Journey | Driven through the screens | Prepared on the server |
|---|---|---|
| create a customer | list, form, look-alike dialog, file, search | nothing |
| create a supplier and a hotel | suppliers list, supplier form and record, hotels list, hotel form, the supplier search, reload | nothing |
| create a departure with a price grid | list, form, formula dialog, grid, reload | nothing |
| create a booking on it | the guided sale up to the quote, the server's live price, the file of the quote, reload | the departure and the customer |
| collect a cash payment | finding the file, opening the cash desk and its "is open" message, the payment, the receipt, the drawer | a confirmed file |
| ask a traveller for a review and publish it | the links tab and its dialog, the public form with no session, the used link, the reviews tab, reply and publish, the agency's public page | a confirmed file |

No journey is `it.todo` today (2026-12-14). When one is, its title says which screen is missing or what it does wrong.

What the harness gives (`src/harness.ts`):

| | |
|---|---|
| `createAgency()` | a fresh agency: `.owner`, `.user(role)`, `.signInAs(role)`, `.tenant(sql)`, `.api` (owner, in-process), `.setStatus(…)`, `.requirePasswordChange(userId)` |
| `signInAs(role, agency?)` | a fresh agency (or the given one) with the browser signed in as a user of that standard role |
| `signInBrowser(email, password)` | the same request the form sends, for tests that are not about the form |
| `openApp(path)` | Testing Library queries over the whole document, plus `user`, `goto(path)`, `currentPath()`, `reload()`, `settle()`, `close()` |
| `settle()` | no request in flight and no loading state (`aria-busy`, spinner) left on screen |
| `field` / `findField` | a control by its visible label |
| `pickLanguage(app, 'ar')` | through the user menu, or the choice under the card on pages without the shell |
| `toasts()` / `findToast(text, { tone })` | the messages in the corner |
| `requests()` / `refusedByServer()` / `describeRequests()` | what the page asked and what the server answered |
| `cookiesForApi()` | the Cookie header the browser would send (the page itself cannot read it) |
| `browser.downloads` / `.prints` / `.opened` | files saved, print dialogs asked, windows opened |

## Known limits

- **jsdom has no layout and loads no stylesheet: nothing here proves how a page looks.** Sizes, positions,
  colours, what a narrow screen hides, whether a button is covered by something else, fonts, right-to-left
  rendering itself (only `dir="rtl"` on `<html>` is checked): none of it is seen. Elements hidden only by CSS
  (`bv-sr-only`, a closed drawer's column) count as present.
- **Stand-ins, not behaviour**: `ResizeObserver` and `IntersectionObserver` never report; scrolling does nothing;
  an element "has a box" when it is in the page and not `hidden`, with zero size.
- **What jsdom cannot do fails the test that relied on it** (a real navigation to another document such as a
  plain link to a download, `window.confirm`, canvas). A print page can be opened by address and its
  "Imprimer" button counted (`browser.prints`); the print layout cannot be checked.
- **One clock and one time zone** for the browser and the server (the process's). A disagreement between a
  person's time zone and the server's cannot show here.
- **React's development build without StrictMode**: effects run once, as in the deployed build.
- **No service worker, no installable-app behaviour, no real network** (latency, lost connections, two tabs).
- The request log of a failed test prints what was typed, test passwords included. Only fictional data belongs here.
