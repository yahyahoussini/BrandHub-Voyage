# @voyage/ui

Design tokens, components, the i18n engine and the API client shared by the two browser apps (`apps/web`, `apps/console`). Everything a screen needs is exported from `@voyage/ui`; this file is the whole reference.

- Source-only package: apps compile it with their own Vite build (`main` is `src/index.ts`). No build step.
- Depends on `react`, `lucide-react` and `@voyage/shared` only. It knows neither the router nor TanStack Query: the app plugs its link in through `KitProvider`, and `QueryState` accepts any object shaped like a query result.
- Check: `npm run typecheck -w @voyage/ui`, and `npx vitest run --root packages/ui` (the helpers, the API client, and every component drawn once in French and Arabic).

## Setup (once per app)

```tsx
import '@fontsource-variable/alexandria';        // the typeface (Latin + Arabic)
import '@voyage/ui/styles/index.css';            // tokens, base, every component
import { I18nProvider, KitProvider } from '@voyage/ui';

<I18nProvider lang={lang} onLangChange={setLang} dictionaries={[APP_TEXTS, ...MODULE_TEXTS]}>
  <KitProvider link={RouterLink}>{app}</KitProvider>
</I18nProvider>
```

| Provider | Props | Gives |
|---|---|---|
| `I18nProvider` | `lang: 'fr'\|'ar'\|'en'`, `onLangChange(lang)`, `dictionaries?: Dictionaries[]` (a stable array; later entries win over earlier ones and over the kit's common words) | `useI18n()`; sets `lang` and `dir` on `<html>` (Arabic is right-to-left) |
| `KitProvider` | `link?: ComponentType<AppLinkProps>` | toasts (`useToast`), the confirmation dialog (`useConfirm`), client-side links for every kit component that takes `to` |

`KitProvider` is `ToastProvider` + `ConfirmProvider` + `LinkProvider component={link}`; the three are exported for an app that needs them apart. `apps/web` already does all of this; a screen module never mounts providers.

## Rules of the kit

- **Classes** start with `bv-`. Screens rarely write CSS: compose components and the utility classes below.
- **Direction**: all CSS uses logical properties. Icons named `…-start` / `…-end` flip in Arabic. Wrap things that are always left-to-right (phone numbers, emails, references) in `dir="ltr"`; `Money` and `MoneyInput` already do.
- **Colour never speaks alone**: a `StatusPill` always carries its word, a selected item also changes weight or gets a mark.
- **One main action** per screen: one `variant="primary"` button.
- **Controls are 44px high**; `size="sm"` (36px) grows back to 44px on touch screens.
- **Controlled inputs**: every control takes `value` and a change callback that receives the value itself (not the event).
- Inside a `Field`, a kit control gets its `id`, `required`, error outline and `aria-describedby` automatically.

### Tokens (`styles/tokens.css`)

Colours: `--bv-blue`, `--bv-blue-dark`, `--bv-blue-soft`, `--bv-ink`, `--bv-ink-2`, `--bv-muted`, `--bv-ground`, `--bv-card`, `--bv-line`, `--bv-line-strong`, and for each tone `ok | warn | danger | paper | supplier | info | neutral`: `--bv-<tone>`, `--bv-<tone>-tint`, `--bv-<tone>-text`.
Type: `--bv-font`, `--bv-text-xs|sm|md|lg|xl|2xl|3xl`, `--bv-leading`, `--bv-leading-tight`, `--bv-weight-regular|medium|bold`.
Space (4px grid): `--bv-space-1|2|3|4|5|6|8|10|12|16`. Radius: `--bv-radius-card` (14px), `-control` (10px), `-sm`, `-pill`.
Sizes: `--bv-control-h` (44px), `-sm` (36px), `-lg` (52px), `--bv-touch` (44px), `--bv-content-max` (1280px).
Other: `--bv-shadow-1|2|3`, `--bv-focus-ring`, `--bv-backdrop`, `--bv-z-sticky|header|drawer|modal|popover|toast`, `--bv-duration`, `--bv-ease`.
Use `--bv-muted` for hints on white cards; on the grey page ground use `--bv-ink-2` (contrast).

### Utility classes (`styles/base.css`)

| Class | Effect |
|---|---|
| `bv-stack`, `bv-stack--sm`, `bv-stack--lg` | vertical flow with a 16 / 8 / 24px gap |
| `bv-row`, `bv-row--end`, `bv-row--between` | horizontal, wrapping, 12px gap; aligned to the end / spread |
| `bv-grow` | takes the remaining width inside a `bv-row` |
| `bv-num` | tabular figures, end-aligned, left-to-right (amounts and counts outside `Money`) |
| `bv-muted`, `bv-nowrap`, `bv-truncate` | quiet text, no wrapping, one line with an ellipsis |
| `bv-sr-only` | for screen readers only |
| `bv-no-print`, `bv-print-only` | hidden on paper / only on paper |
| `bv-span-2`, `bv-span-3`, `bv-span-4`, `bv-span-full` | columns taken by a child of `FormGrid` that is not a `Field` |
| `bv-tone-<tone>` | sets `--tone`, `--tone-tint`, `--tone-text` for custom tinted blocks |
| `bv-on-brand` | on a blue surface: white text, ghost buttons and focus rings |

## Actions

### Button

| Prop | Type | Default | Notes |
|---|---|---|---|
| `variant` | `'primary' \| 'secondary' \| 'ghost' \| 'danger'` | `'secondary'` | primary: the screen's one main action |
| `size` | `'sm' \| 'md' \| 'lg'` | `'md'` | |
| `icon`, `trailingIcon` | `IconName` | | |
| `loading` | `boolean` | `false` | spinner, clicks refused |
| `block` | `boolean` | `false` | full width |
| `type` | `'button' \| 'submit' \| 'reset'` | `'button'` | |
| `to` | `string` | | renders a link that looks like the button |
| …rest | native `<button>` attributes | | `disabled`, `onClick`, `ref`… |

```tsx
<Button variant="primary" icon="add" to="/hotels/new">{t('catalogue.hotels.new')}</Button>
<Button type="submit" variant="primary" loading={save.isPending}>{t('common.save')}</Button>
<Button variant="danger" icon="delete" onClick={remove}>{t('common.delete')}</Button>
```

### IconButton

A button with only an icon. `label` is required: it is the accessible name and the tooltip.

| Prop | Type | Default |
|---|---|---|
| `icon` | `IconName` | required |
| `label` | `string` | required |
| `variant` | `ButtonVariant` | `'ghost'` |
| `size`, `loading`, `type`, `to`, …rest | as `Button` | |

```tsx
<IconButton icon="print" label={t('common.print')} onClick={() => window.print()} />
<IconButton icon="edit" label={t('common.edit')} to={`/hotels/${hotel.id}`} />
<IconButton icon="delete" label={t('common.delete')} variant="danger" size="sm" onClick={remove} />
```

### Menu

A button that opens a short list of actions (the `⋮` of a row, "Actions" of a page).

| Prop | Type | Default | Notes |
|---|---|---|---|
| `items` | `MenuItem[]` | required | see below |
| `label` | `string` | required | the button's text, or its accessible name when `iconOnly` |
| `icon` | `IconName` | `'more-vertical'` | |
| `iconOnly` | `boolean` | `true` | `false`: icon + label |
| `variant`, `size` | as `Button` | `'ghost'`, `'md'` | |
| `align` | `'start' \| 'end'` | `'end'` | edge the list lines up with |
| `trigger` | `ReactNode` | | replaces the inside of the button |
| `disabled` | `boolean` | `false` | |

`MenuItem` is `{ id, label, icon?, onSelect?, to?, tone?: 'default'|'danger', disabled?, checked?, hidden? }`, `{ type: 'separator' }` or `{ type: 'heading', label }`. `hidden: !can('…')` leaves a line out.

```tsx
<Menu label={t('common.actions')} items={[
  { id: 'edit', label: t('common.edit'), icon: 'edit', to: `/hotels/${id}` },
  { id: 'delete', label: t('common.delete'), icon: 'delete', tone: 'danger', onSelect: remove, hidden: !can('catalogue.write') }]} />
```

### FileButton

Opens the file picker (or the camera on phones) and hands each file to `onFile`.

| Prop | Type | Default | Notes |
|---|---|---|---|
| `onFile` | `(file: File) => void` | required | once per file |
| `accept` | `string` | PDF and images | |
| `multiple` | `boolean` | `false` | |
| `maxBytes` | `number` | | larger files go to `onReject(file, 'too_large')` |
| `onReject` | `(file, reason) => void` | | |
| `capture` | `'environment' \| 'user'` | | open the camera directly |
| `children` | `ReactNode` | "Choisir un fichier" | |
| `icon`, `variant`, `size`, `loading`, `disabled` | as `Button` | | |

```tsx
<FileButton icon="scan" capture="environment" maxBytes={10_000_000} loading={upload.isPending}
  onFile={(file) => upload.mutate(file)} onReject={() => toast.error(t('visa.file_too_large'))}>
  {t('visa.scan_passport')}</FileButton>
```

### AppLink

A link that navigates the way the app does. Props: `to: string` plus native `<a>` attributes.

```tsx
<AppLink to={`/bookings/${booking.id}`}>{booking.reference}</AppLink>
<AppLink to="https://www.example.com" target="_blank" rel="noreferrer">{t('common.open')}</AppLink>
<AppLink to="/hotels" className="bv-muted">{t('common.back')}</AppLink>
```

## Forms

### Field and FormGrid

`Field` gives a control its label, hint and error. `FormGrid` lays fields out in columns (1 under 640px, 2 from 640px, the full count from 960px).

| `Field` prop | Type | Default | Notes |
|---|---|---|---|
| `label` | `ReactNode` | required | |
| `hint` | `ReactNode` | | help under the control |
| `error` | `ReactNode` | | replaces the hint, announced; `''`/`undefined` = none |
| `required` | `boolean` | `false` | marks the label and the control |
| `group` | `boolean` | `false` | for `Segmented`, `Switch` or several checkboxes under one label |
| `span` | `1 \| 2 \| 3 \| 4 \| 'full'` | | columns taken in a `FormGrid` |
| `hideLabel` | `boolean` | `false` | label for screen readers only |
| `htmlFor` | `string` | | for a control that is not from the kit |

`FormGrid`: `columns?: 1 | 2 | 3 | 4` (default 2). A custom control reads the wiring with `useFieldControl()` → `{ id, required, invalid, 'aria-describedby', 'aria-invalid', 'aria-labelledby' }`.

```tsx
<FormGrid columns={2}>
  <Field label={t('common.name')} error={errors.name} required><Input value={name} onValueChange={setName} /></Field>
  <Field label={t('common.notes')} hint={t('crm.notes_hint')} span="full"><Textarea value={notes} onValueChange={setNotes} /></Field></FormGrid>
```

### Input, PasswordInput, Textarea

| Prop | Type | Default | Notes |
|---|---|---|---|
| `value`, `onValueChange` | `string`, `(value: string) => void` | | `onChange` (the event) also works |
| `invalid` | `boolean` | from `Field` | |
| `leading`, `trailing` | `ReactNode` | | inside the box (an icon, a unit) — `Input` only |
| `size` | `'sm' \| 'md'` | `'md'` | `Input` only |
| …rest | native attributes | | `type`, `maxLength`, `autoComplete`, `dir`, `ref`… |

`PasswordInput` is an `Input` with a show/hide button (no `type`, no `trailing`). `Textarea` takes `rows` (default 3).

```tsx
<Input value={email} onValueChange={setEmail} type="email" dir="ltr" autoComplete="email" />
<Input value={nights} onValueChange={setNights} inputMode="numeric" trailing={t('catalogue.nights')} />
<PasswordInput value={password} onValueChange={setPassword} autoComplete="current-password" />
```

### Select

A native select: right for up to ~30 fixed choices. For records from the server use `AsyncSelect`.

| Prop | Type | Default | Notes |
|---|---|---|---|
| `options` | `{ value: V; label: string; disabled? }[]` | required | |
| `value` | `V \| ''` | required | `''` = nothing chosen |
| `onChange` | `(value: V \| '') => void` | required | |
| `placeholder` | `string` | | a first line with the empty value ("Choisir…", "Tous") |
| `invalid`, `size`, …rest | | | native `<select>` attributes |

```tsx
<Select<MealPlan> value={plan} onChange={setPlan} placeholder={t('common.select')}
  options={MEAL_PLANS.map((value) => ({ value, label: t(enumKey('meal_plan', value)) }))} />
```

### AsyncSelect

Search-as-you-type picker for a record that lives on the server (a customer, a hotel, a departure).

| Prop | Type | Default | Notes |
|---|---|---|---|
| `value` | `T \| null` | required | the chosen record |
| `onChange` | `(value: T \| null) => void` | required | |
| `load` | `(query: string, signal: AbortSignal) => Promise<T[]>` | required | `''` when the list opens; pass `signal` to the request |
| `getKey`, `getLabel` | `(option: T) => string` | required | identity, and the text shown once chosen |
| `renderOption` | `(option, { active, selected }) => ReactNode` | | a richer line in the list |
| `clearable` | `boolean` | `true` | |
| `placeholder` | `string` | | |
| `minChars` | `number` | `0` | letters needed before searching |
| `debounce` | `number` | `250` | ms |
| `onCreate` | `(query: string) => void` | | adds a last line "Créer « … »" |
| `leadingIcon` | `IconName` | | |
| `disabled`, `invalid`, `required`, `id`, `name`, `autoFocus`, `aria-label` | | | |

```tsx
<AsyncSelect<Party> value={customer} onChange={setCustomer} getKey={(p) => p.id} getLabel={(p) => p.full_name}
  load={(search, signal) => api.get<ListResult<Party>>('/parties', { query: { search, limit: 20 }, signal }).then((r) => r.items)}
  onCreate={(name) => openNewCustomer(name)} leadingIcon="user" />
```

### Checkbox and Switch

| Prop | Type | Notes |
|---|---|---|
| `checked` | `boolean` | required |
| `onChange` | `(checked: boolean) => void` | required |
| `label` | `ReactNode` | without it, give `aria-label` |
| `description` | `ReactNode` | a quieter second line |
| `indeterminate` | `boolean` | `Checkbox` only: "some are selected" |
| …rest | native attributes | `disabled`, `name`… |

`Switch` is for a setting that applies as soon as the form is saved (on/off); `Checkbox` for selections and agreements.

```tsx
<Checkbox checked={withVisa} onChange={setWithVisa} label={t('bookings.with_visa')} />
<Switch checked={active} onChange={setActive} label={t('common.active')} description={t('catalogue.active_hint')} />
<Checkbox checked={allSelected} indeterminate={someSelected} onChange={toggleAll} aria-label={t('common.select')} />
```

### Segmented

Two to five exclusive choices, all visible (radio buttons underneath).

| Prop | Type | Default |
|---|---|---|
| `options` | `{ value: V; label: string; icon?; disabled? }[]` | required |
| `value` | `V \| null` | required |
| `onChange` | `(value: V) => void` | required |
| `size` | `'sm' \| 'md'` | `'md'` |
| `block` | `boolean` | `false` |
| `disabled`, `name`, `aria-label` | | |

```tsx
<Field label={t('bookings.kind')} group>
  <Segmented<BookingKind> value={kind} onChange={setKind}
    options={BOOKING_KINDS.map((value) => ({ value, label: t(enumKey('booking_kind', value)) }))} /></Field>
```

### DateInput

The browser's own date picker. Values are calendar days as text.

| Prop | Type | Notes |
|---|---|---|
| `value` | `string \| null \| undefined` | `'YYYY-MM-DD'`, `''`/`null` = no date |
| `onChange` | `(value: string) => void` | `'YYYY-MM-DD'` or `''` |
| `min`, `max` | `string` | `'YYYY-MM-DD'` |
| …rest | as `Input` | `disabled`, `size`… |

```tsx
<DateInput value={checkIn} onChange={setCheckIn} min={todayIso()} />
<DateInput value={checkOut} onChange={setCheckOut} min={checkIn ? addDays(checkIn, 1) : undefined} />
<DateInput value={birthDate} onChange={setBirthDate} max={todayIso()} />
```

### MoneyInput

Amounts are integers in minor units (centimes) everywhere: `125000` is `1 250,00 DH`.

| Prop | Type | Default | Notes |
|---|---|---|---|
| `value` | `number \| null \| undefined` | required | minor units |
| `onChange` | `(minor: number \| null) => void` | required | `null` when emptied |
| `currency` | `string \| null` | `'MAD'` | written "DH"; `null` shows no unit |
| `allowNegative` | `boolean` | `false` | |
| `onValidityChange` | `(invalid: boolean) => void` | | the text is not an amount: refuse to save |
| …rest | as `Input` | | |

```tsx
<MoneyInput value={depositMinor} onChange={setDepositMinor} onValidityChange={setDepositInvalid} />
<MoneyInput value={rateMinor} onChange={setRateMinor} currency="SAR" />
<MoneyInput value={correctionMinor} onChange={setCorrectionMinor} allowNegative />
```

### SearchInput

A search box that reports once typing pauses.

| Prop | Type | Default | Notes |
|---|---|---|---|
| `value` | `string` | required | the text the list is filtered by |
| `onChange` | `(value: string) => void` | required | after the pause; at once on Enter and on clear |
| `delay` | `number` | `300` | ms |
| …rest | as `Input` | | `placeholder`, `aria-label`… |

```tsx
<SearchInput value={search} placeholder={t('crm.search')}
  onChange={(value) => { setSearch(value); setOffset(0); }} />
```

## Layout

### PageHeader

The top of every page: the one `<h1>`, an optional way back, the actions.

| Prop | Type | Notes |
|---|---|---|
| `title` | `ReactNode` | required |
| `subtitle` | `ReactNode` | |
| `back` | `{ to: string; label: string }` | link to the list this page belongs to |
| `actions` | `ReactNode` | buttons at the end, one primary at most |
| `meta` | `ReactNode` | beside the title: a `StatusPill`, a reference |
| `children` | `ReactNode` | a second row: `Tabs`, filters, a search box |

```tsx
<PageHeader title={booking.reference} meta={<StatusPill tone="ok">{t(enumKey('booking_status', booking.status))}</StatusPill>}
  back={{ to: '/bookings', label: t('bookings.title') }}
  actions={<Button variant="primary" icon="payment">{t('bookings.collect')}</Button>} />
```

### Card and Section

`Card`: a white surface (14px radius, 1px line). `Section`: a titled part of a page without a surface.

| `Card` prop | Type | Default | Notes |
|---|---|---|---|
| `title`, `subtitle` | `ReactNode` | | heading inside the card |
| `actions` | `ReactNode` | | end of the heading row |
| `padding` | `'none' \| 'sm' \| 'md'` | `'md'` | `'none'` around a `Table` |
| `soft` | `boolean` | `false` | soft blue ground |
| `footer` | `ReactNode` | | e.g. `Pagination` |

`Section`: `title` (required), `description?`, `actions?`. Both accept native attributes.

```tsx
<Card title={t('bookings.travellers')} actions={<Button size="sm" icon="add">{t('common.add')}</Button>} padding="none">
  <Table columns={columns} rows={travellers} rowKey={(row) => row.id} />
</Card>
```

### Tabs and TabPanel

| `Tabs` prop | Type | Notes |
|---|---|---|
| `tabs` | `{ id: V; label: string; icon?; badge?; disabled? }[]` | required |
| `value`, `onChange` | `V`, `(id: V) => void` | required |
| `aria-label` | `string` | required |
| `idBase` | `string` | give the same value to the panels |

`TabPanel`: `id`, `value` (renders only when equal), `idBase?`, `children`.

```tsx
<Tabs aria-label={t('bookings.sections')} idBase="booking" value={tab} onChange={setTab}
  tabs={[{ id: 'lines', label: t('bookings.lines') }, { id: 'payments', label: t('bookings.payments'), badge: <Badge>{count}</Badge> }]} />
<TabPanel idBase="booking" id="lines" value={tab}><Lines /></TabPanel>
```

### DescriptionList

The facts of a record as label / value pairs.

| Prop | Type | Default | Notes |
|---|---|---|---|
| `items` | `{ label; value; wide?; hidden? }[]` | required | empty values are drawn as "—" |
| `columns` | `1 \| 2 \| 3` | `2` | one column on phones |
| `layout` | `'stacked' \| 'inline'` | `'stacked'` | `inline`: value at the end of the line (totals) |

```tsx
<DescriptionList columns={3} items={[
  { label: t('common.phone'), value: <span dir="ltr">{party.phone}</span> },
  { label: t('common.address'), value: party.address, wide: true }]} />
```

### KpiTile

One key figure of a dashboard.

| Prop | Type | Default | Notes |
|---|---|---|---|
| `label` | `ReactNode` | required | what is measured |
| `value` | `ReactNode` | required | a `<Money>`, a count |
| `hint` | `ReactNode` | | the period, a comparison |
| `icon` | `IconName` | | |
| `tone` | `Tone` | `'neutral'` | |
| `to` | `string` | | the whole tile links to the list behind the number |
| `loading` | `boolean` | `false` | |

```tsx
<KpiTile label={t('money.collected_month')} value={<Money minor={stats.collected_minor} decimals={false} />}
  hint={t('money.receipts', { count: stats.receipts })} icon="cash" tone="ok" to="/payments" loading={query.isPending} />
```

### Stepper

The steps of a guided flow (a booking in four steps).

| Prop | Type | Notes |
|---|---|---|
| `steps` | `{ id: string; label: string; description? }[]` | required |
| `current` | `string` | required: the step being filled in |
| `onStepClick` | `(id: string) => void` | lets the person go back to a finished step |

```tsx
<Stepper current={step} onStepClick={setStep} steps={[
  { id: 'customer', label: t('bookings.step.customer') }, { id: 'travellers', label: t('bookings.step.travellers') },
  { id: 'rooms', label: t('bookings.step.rooms') }, { id: 'payment', label: t('bookings.step.payment') }]} />
```

## Data

### Table

Rows and columns from 720px; one stacked card per row below (each value preceded by its column title). On paper it is always a real table.

| `Table` prop | Type | Notes |
|---|---|---|
| `columns` | `Column<T>[]` | required |
| `rows` | `T[] \| undefined` | `undefined` while the first load runs |
| `rowKey` | `(row, index) => string \| number` | required |
| `onRowClick` | `(row, index) => void` | rows open on click, Enter or Space |
| `loading` | `boolean` | no rows: placeholder lines; with rows: they stay, dimmed |
| `empty` | `ReactNode` | default "Aucun élément à afficher" |
| `caption` | `string` | names the table for screen readers |
| `selectedKey` | `string \| number \| null` | highlights one row |
| `dense` | `boolean` | tighter rows (rooming, manifests) |
| `footer` | `ReactNode` | `<tr><td>…</td></tr>` rows of totals |

| `Column<T>` | Type | Notes |
|---|---|---|
| `key` | `string` | unique; also the property shown when `render` is absent |
| `header` | `string` | translated title |
| `render` | `(row, index) => ReactNode` | |
| `numeric` | `boolean` | end-aligned tabular figures |
| `align` | `'start' \| 'center' \| 'end'` | |
| `width` | `string` | CSS width |
| `primary` | `boolean` | the card's title on phones |
| `hideOnNarrow`, `hideLabelOnNarrow` | `boolean` | on phones: leave the column out / drop its label (action buttons) |

```tsx
const columns: Column<Hotel>[] = [{ key: 'name', header: t('common.name'), primary: true },
  { key: 'rate', header: t('common.price'), numeric: true, render: (hotel) => <Money minor={hotel.rate_minor} /> }];
<Table columns={columns} rows={query.data?.items} rowKey={(hotel) => hotel.id} loading={query.isFetching} onRowClick={open} />
```

### Pagination

Matches the API's lists (`?limit=&offset=` → `{ items, total }`). Draws nothing when everything fits on one page and no size choice is offered.

| Prop | Type | Notes |
|---|---|---|
| `total`, `limit`, `offset` | `number` | required |
| `onChange` | `(offset: number) => void` | required |
| `pageSizes` | `number[]` | e.g. `[25, 50, 100]` |
| `onLimitChange` | `(limit: number) => void` | with `pageSizes`; reset the offset to 0 yourself |

```tsx
<Pagination total={list.total} limit={limit} offset={offset} onChange={setOffset}
  pageSizes={[25, 50, 100]} onLimitChange={(next) => { setLimit(next); setOffset(0); }} />
```

### Money

| Prop | Type | Default | Notes |
|---|---|---|---|
| `minor` | `number \| null \| undefined` | required | minor units; empty is "—" |
| `currency` | `string` | `'MAD'` | written "DH" |
| `decimals` | `boolean` | `true` | `false`: "1 250 DH" |
| `tone` | `'default' \| 'ok' \| 'warn' \| 'danger' \| 'muted'` | `'default'` | |
| `signed` | `boolean` | `false` | "+" before positive amounts |
| `strong` | `boolean` | `false` | a document's total |

```tsx
<Money minor={booking.total_minor} strong />
<Money minor={booking.balance_minor} tone={booking.balance_minor > 0 ? 'danger' : 'ok'} />
<Money minor={movement.amount_minor} signed currency={movement.currency} />
```

### DateText

| Prop | Type | Default | Notes |
|---|---|---|---|
| `value` | `string \| number \| Date \| null \| undefined` | required | `'YYYY-MM-DD'` or an ISO instant; empty is "—" |
| `format` | `'date' \| 'long' \| 'short' \| 'datetime' \| 'time' \| 'month' \| 'weekday'` | `'date'` | `date` "10 fév. 2027", `long` "mercredi 10 février 2027", `short` "10/02/2027" |

```tsx
<DateText value={departure.start_date} />
<DateText value={payment.created_at} format="datetime" />
<DateText value={departure.start_date} format="long" />
```

### StatusPill and Badge

`Tone` is `'ok' | 'warn' | 'danger' | 'info' | 'paper' | 'supplier' | 'neutral'` (ok: paid, confirmed · warn: due, option, pending · danger: overdue, cancelled · paper: cheques and LCN · supplier: suppliers and costs).

| Component | Props |
|---|---|
| `StatusPill` | `tone` (required), `children` (the status in words, required), `icon?`, `solid?` |
| `Badge` | `tone?` (default `'neutral'`), `children` — a small count or tag |

```tsx
<StatusPill tone="warn">{t(enumKey('booking_status', 'option'))}</StatusPill>
<StatusPill tone="paper" icon="cheque">{t(enumKey('payment_method', 'cheque'))}</StatusPill>
<Badge tone="danger">{overdueCount}</Badge>
```

### Icon

| Prop | Type | Default | Notes |
|---|---|---|---|
| `name` | `IconName` | required | list below |
| `size` | `number` | `20` | px |
| `label` | `string` | | without it the icon is decoration (hidden from screen readers) |
| `strokeWidth` | `number` | `2` | |

```tsx
<Icon name="hotel" />
<Icon name="warning" size={16} label={t('visa.expires_soon')} />
<Icon name="chevron-end" size={18} className="bv-muted" />
```

Names (`ICON_NAMES`, guard `isIconName(value)`): `home dashboard menu more more-vertical grid list table layers` · `chevron-down chevron-up chevron-left chevron-right chevron-start chevron-end arrow-up arrow-down arrow-left arrow-right arrow-start arrow-end swap sort external link` · `add remove edit delete save close check check-all search filter tune refresh repeat undo reset copy print download upload attach send share archive block show hide scan qr` · `info help warning alert success error dot loading offline verified done bell flag star bookmark sparkles target award thumbs-up thumbs-down` · `user users user-add user-check user-off user-settings contact baby agency branch organisation partner network` · `umrah trip departure arrival flight hotel room rooming bus train ferry car transfer luggage meal map place globe world ticket package supplier service gift` · `lead booking booking-confirmed quote contract clipboard tag discount percent` · `passport id-card visa document documents file file-check file-pending spreadsheet folder image camera vaccination health manifest note` · `money cash cash-desk payment receipt invoice cheque card bank wallet savings calculator balance commission trend-up trend-down chart chart-line chart-pie report` · `calendar calendar-days calendar-check calendar-clock calendar-add calendar-range clock timer pending history` · `phone mail message chat inbox feedback incident` · `settings shield shield-check shield-alert key lock unlock sign-in sign-out language number audit`.

Navigation entries and every kit prop take these names; modules do not import `lucide-react` themselves.

## Feedback

### Alert, EmptyState, Spinner, Skeleton

| Component | Props |
|---|---|
| `Alert` | `tone?: 'info' \| 'ok' \| 'warn' \| 'danger'` (default `'info'`), `title?`, `children`, `actions?`, `onDismiss?` — a message that stays in the page |
| `EmptyState` | `title` (required), `description?`, `icon?` (default `'inbox'`), `action?`, `compact?` |
| `Spinner` | `size?` (20), `label?` (default "Chargement…"; `''` when a visible text already says so) |
| `Skeleton` | `variant?: 'text' \| 'block'`, `lines?` (1), `width?`, `height?` |

```tsx
<Alert tone="warn" title={t('bookings.balance_due')}>{t('bookings.balance_due_text', { days })}</Alert>
<EmptyState icon="hotel" title={t('catalogue.hotels.empty')} action={<Button variant="primary" to="/hotels/new">{t('common.add')}</Button>} />
<Skeleton lines={3} />
```

### QueryState

Draws the three states of a load so no screen forgets one: placeholder lines, a failure panel with "Réessayer", the empty state, then the data. Takes a TanStack Query result (or anything with `data`, `error`, `isPending`, `isError`, `refetch`).

| Prop | Type | Notes |
|---|---|---|
| `query` | `QueryLike<T>` | required |
| `children` | `(data: T) => ReactNode` | required |
| `loading` | `ReactNode` | default: placeholder lines |
| `isEmpty` | `(data: T) => boolean` | when the data counts as nothing |
| `empty` | `ReactNode` | shown when `isEmpty` says so |
| `renderError` | `(error, retry) => ReactNode` | replaces the failure panel |

```tsx
<QueryState query={hotels} isEmpty={(list) => list.total === 0} empty={<EmptyState title={t('catalogue.hotels.empty')} />}>
  {(list) => <Table columns={columns} rows={list.items} rowKey={(hotel) => hotel.id} />}
</QueryState>
```

### useToast

`const toast = useToast()` → `success(message)`, `info(message)`, `warning(message)`, `error(problem)`, `show({ tone?, message, title?, duration?, action?: { label, onClick } })`, `dismiss(id)`. `error` accepts the caught error itself and words it like `errorText` (below). Toasts last 5s (8s for errors).

```tsx
const toast = useToast();
save.mutate(values, { onSuccess: () => toast.success(t('common.saved')), onError: (error) => toast.error(error) });
toast.show({ tone: 'info', message: t('crm.archived'), action: { label: t('common.cancel'), onClick: restore } });
```

### useConfirm and ConfirmDialog

`const confirm = useConfirm()` asks a yes/no question and resolves to `true` or `false`. Options: `title` (required), `message?`, `confirmLabel?` (the verb of the action, default "Confirmer"), `cancelLabel?`, `tone?: 'primary' | 'danger'`, `confirmIcon?`. A plain string is the title.

`ConfirmDialog` is the controlled form, for a confirmation that needs content (a reason field) or stays open while the action runs: `open`, `title`, `message?`, `confirmLabel?`, `cancelLabel?`, `tone?`, `confirmIcon?`, `busy?`, `onConfirm`, `onCancel`, `children?`.

```tsx
const confirm = useConfirm();
const ok = await confirm({ title: t('bookings.cancel_title', { ref }), message: t('bookings.cancel_text'), confirmLabel: t('bookings.cancel'), tone: 'danger' });
if (ok) cancel.mutate();
```

### ErrorBoundary and ErrorPanel

`ErrorBoundary` keeps a crash in one part of the screen: `children`, `fallback?: (error, reset) => ReactNode`, `onError?`, `resetKey?` (a change forgets the error). `ErrorPanel` is the default look of a failure: `message?`, `onRetry?`.

```tsx
<ErrorBoundary resetKey={booking.id}><RoomingBoard booking={booking} /></ErrorBoundary>
<ErrorPanel message={say(query.error)} onRetry={() => query.refetch()} />
<ErrorBoundary fallback={(error, reset) => <Alert tone="danger" actions={<Button onClick={reset}>{t('common.retry')}</Button>}>{error.message}</Alert>}>…</ErrorBoundary>
```

## Overlays

### Modal and Drawer

Focus is trapped inside and returns to where it was; Escape and a press outside close (unless `dismissable={false}`); a bottom sheet on phones.

| Prop | Type | Default | Notes |
|---|---|---|---|
| `open` | `boolean` | required | |
| `onClose` | `() => void` | required | |
| `title` | `ReactNode` | required | |
| `description` | `ReactNode` | | |
| `size` | Modal `'sm' \| 'md' \| 'lg' \| 'xl'` (420 / 560 / 760 / 1000px) · Drawer `'sm' \| 'md' \| 'lg'` (320 / 440 / 640px) | `'md'` | |
| `side` | `'start' \| 'end'` | `'end'` | `Drawer` only |
| `footer` | `ReactNode` | | the action row |
| `dismissable` | `boolean` | `true` | `false` while closing would lose work |
| `initialFocus` | `RefObject<HTMLElement>` | | default: the element marked `data-autofocus`, else the first control |

```tsx
<Modal open={open} onClose={close} title={t('money.new_payment')} dismissable={!save.isPending}
  footer={<><Button onClick={close}>{t('common.cancel')}</Button><Button variant="primary" loading={save.isPending} onClick={submit}>{t('common.save')}</Button></>}>
  <PaymentForm /></Modal>
```

### LockScreen and useSessionLock (the quick lock)

Used once per application, by its session gate: a screen module never mounts them.

| name | props / options | what it does |
|---|---|---|
| `LockScreen` | `onUnlock(password): Promise<void>`, `onSignOut()` | A blank white page over everything. No name, no logo. The password box is mounted and focused but invisible until a key or a click, and fades again after 30 seconds when empty. A refusal with `details.tries_left` is worded with the tries left |
| `useSessionLock(options)` | `name` (storage prefix), `state` (`'open'`, `'locked'`, `'off'`), `idleMinutes`, `neutralTitle`, `neutralPath`, `onLock(reason)`, `onLockedElsewhere()`, `onUnlockedElsewhere()`, `onAlive()` | While open: Ctrl/Cmd + Shift + L calls `onLock('manual')`; no key, click or pointer move in any tab for `idleMinutes` calls `onLock('idle')`; `onAlive()` at most once a minute while somebody is active. While locked: the tab's title, icons and address are replaced and put back on unlock. Follows the other tabs through `localStorage` |
| `tellOtherTabs(name, 'locked' or 'unlocked')`, `lockedWhenLastSeen(name)`, `isLockShortcut(event)` | | The pieces the two applications' session providers use |

## Printing

### PrintPage, PrintSignatures, PageBreak

An A4 document for a `/print/…` route: a toolbar on screen ("Retour", "Imprimer", your `actions`), the agency's letterhead, the title and reference, your content, and the legal identifiers (licence, ICE, RC, IF, patente, CNSS) at the foot.

| `PrintPage` prop | Type | Notes |
|---|---|---|
| `agency` | `PrintAgency` | required: `{ name, legal_name?, address?, city?, phone?, email?, website?, licence_type?, licence_no?, ice?, rc?, if_no?, patente?, cnss?, logo_url? }` — the columns of `agency`, with `name` = trade name |
| `title` | `string` | required: "Reçu de paiement" |
| `reference` | `ReactNode` | the document's number |
| `meta` | `ReactNode` | lines under the reference: date, branch, cashier |
| `footer` | `ReactNode` | above the identifiers (the agency's `document_footer` setting) |
| `orientation` | `'portrait' \| 'landscape'` | default portrait; landscape for rooming lists and manifests |
| `onBack` | `() => void` | default: one page back |
| `actions` | `ReactNode` | extra toolbar buttons, not printed |

`PrintSignatures`: `labels: string[]` (one box per signer). `PageBreak` starts a new sheet. Class `bv-avoid-break` keeps a block on one sheet.

```tsx
<PrintPage agency={{ ...agency, name: agency.trade_name }} title={t('money.receipt')} reference={receipt.reference} meta={<DateText value={receipt.created_at} />}>
  <DescriptionList layout="inline" items={lines} /><PrintSignatures labels={[t('money.sign_customer'), t('money.sign_agency')]} />
</PrintPage>
```

## Texts and languages

```tsx
const { t, lang, dir, setLang, has } = useI18n();
t('bookings.total');                         // current language, then French, then the key itself
t('bookings.due_in', { days: 3 });           // "{days}" is replaced
t('guides.count', { count });                // plural: tries "guides.count#one" / "#other" (the language's own categories), then the plain key
```

- A dictionary is `{ fr: { key: text }, ar: {…}, en: {…} }` (`Dictionaries`). French is the source; give all three.
- `LANGS`, `LANG_NAMES` (each language named in itself), `isLang(value)`, `directionOf(lang)`. Outside React (tests, scripts): `mergeDictionaries(sources)` then `translate(merged, lang, key, vars?)`; `COMMON_DICTIONARY` is the kit's own source.
- **Enums**: every enum of `@voyage/shared` has its labels: `t(enumKey('booking_status', booking.status))`. Names: `locale booking_kind booking_status departure_kind departure_status pax_type meal_plan supplier_kind supplier_contract_kind booking_line_kind booking_line_status vat_regime payment_method out_method instrument_status refund_status expense_category person_document_kind person_relation lead_status lead_source visa_status document_check_status passport_action rooming_plan_status room_gender_tag partner_kind commission_basis incident_category incident_severity agency_status occupancy` (occupancy takes the number of beds).
- **Common words** (do not redeclare them): `common.` + `save cancel close confirm delete remove edit add create new duplicate search search_placeholder clear filter filters reset apply yes no ok back next previous continue finish submit send retry refresh print download upload choose_file export import copy copied view open select show hide actions more details menu loading saving saved created deleted none all optional required active inactive archived enabled disabled no_results empty name full_name phone email address city country notes comment reason description reference status type date from to today amount currency quantity price total subtotal paid balance deposit branch created_at updated_at created_by unsaved language`, and `common.field.required|invalid_amount|invalid_date|invalid_email|invalid_phone`, `common.confirm.title|message`, `common.error.title|unexpected|load|stale|reload`.
- **Errors**: `errorText(error, t)` (hook form: `const say = useErrorText()`) gives the sentence for a failure: the text under `error.<code>` when the dictionary has one, else the server's message. The kit translates `network unauthorized forbidden not_found validation bad_request check_failed bad_status retry duplicate still_referenced too_many_requests bad_credentials agency_suspended agency_closed csrf internal`. A module translates its own rule codes by declaring `error.<code>` in its dictionary; `{placeholders}` are filled from the error's `details`.

```tsx
const say = useErrorText();
{query.isError ? <Alert tone="danger">{say(query.error)}</Alert> : null}
toast.error(error); // same wording
```

### Formatting helpers

| Function | Result |
|---|---|
| `formatDate(value, lang, format?)` | what `DateText` shows, as a string |
| `formatNumber(value, lang, options?)` | "12 500,5" (fr, ar) / "12,500.5" (en); `Intl.NumberFormat` options |
| `formatPercent(basisPoints, lang)` | 1050 → "10,5 %" |
| `todayIso()`, `toIsoDate(date)`, `addDays('YYYY-MM-DD', n)`, `parseDateValue(value)` | calendar-day helpers (local time, no time-zone drift) |
| `amountText(minor)` | "1 250,00" without the currency |
| `parseAmount(text, allowNegative?)` | `{ ok: true, minor }` or `{ ok: false }` — accepts "1 250,5", "1250.50", Arabic digits |
| `useDebounced(value, delay)` | the value once it has stopped changing |
| `cx(...classes)` | joins class names, skipping falsy ones |

Dates use Western digits in the three languages; Arabic shows Moroccan month names. `formatMoney` / `parseMoney` live in `@voyage/shared`.

## API client

`apps/web` exports a ready instance as `api` from `core/api`. The client adds `X-Requested-With: VoyageApp`, sends the session cookie, parses JSON and throws `ApiError`.

```ts
const api = createApi({ prefix: '/api' });   // options: prefix, baseUrl?, fetch?, onUnauthorized?, onError?
```

| Method | Notes |
|---|---|
| `api.get<T>(path, { query?, signal?, headers? })` | `query`: `null`, `undefined` and `''` are left out, arrays repeat the key |
| `api.post<T>(path, body?, { idempotencyKey?, … })` | pass `idempotencyKey: newIdempotencyKey()` (created once per form, not per click) for anything that must not happen twice: payments, bookings |
| `api.patch<T>(path, body?, options?)`, `api.put<T>(…)`, `api.del<T>(path, options?)` | |
| `api.upload<T>(path, file, { method?, contentType?, … })` | the file as the raw body (PDF, JPEG, PNG, WebP; anything else as `application/octet-stream`) |
| `api.download(path, options?)` | → `{ blob, filename, contentType }`; hand it to `saveBlob(blob, filename)` |
| `api.url(path, query?)` | the full address, for `<img src>` and `window.open` |

`ApiError`: `status` (0 when the server could not be reached), `code` (`'validation'`, `'forbidden'`, `'network'`, a module's rule code…), `message` (the server's sentence, in English), `details`, and `fieldErrors` — for a 400 `validation`, a map `{ 'field.path': message }` to show under the fields. `isApiError(value)` narrows. `ListResult<T>` is `{ items: T[]; total: number }`.

```ts
const list = await api.get<ListResult<Hotel>>('/hotels', { query: { search, limit: 25, offset }, signal });
const receipt = await api.post<Receipt>('/payments', body, { idempotencyKey });
const { blob, filename } = await api.download(`/bookings/${id}/contract.pdf`); saveBlob(blob, filename ?? 'contrat.pdf');
```
