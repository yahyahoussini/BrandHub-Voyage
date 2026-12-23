# @voyage/web: the agencies' application

The shell every agency user works in: sign-in, session, navigation, language, and the frame around the screens. The screens themselves live in **modules**, one folder each under `src/modules/`, which the shell discovers by itself. With no module at all the application still builds and runs (sign-in, profile, password, a default first page).

| Command (from the repository root) | Does |
|---|---|
| `npm run dev -w @voyage/web` | Vite dev server on :5173; `/api` is proxied to the server on `127.0.0.1:8080` (start it with `npm run dev:server`) |
| `npm run typecheck -w @voyage/web` | TypeScript, strict |
| `npm run build -w @voyage/web` | production build into `apps/web/dist`, the folder the server serves (`apps/server/src/core/config.ts`, `webDir`) |
| `npx vitest run --root apps/web` | the shell drawn around made-up modules and sessions (`test/shell.test.tsx`): sign-in, navigation by permission, guards, print routes, languages |

## What the shell owns (`src/core`, do not edit from a module)

| File | What it gives a module |
|---|---|
| `core/module.ts` | `defineModule`, the types `NavItem`, `ModuleRoute`, `NavGroup`, `PermissionRule` |
| `core/api.ts` | `api` (`get/post/patch/put/del/upload/download/url`), `ApiError`, `isApiError`, `newIdempotencyKey`, `saveBlob`, `ListResult` |
| `core/auth.tsx` | `useAuth()` → `{ user, agency, settings, branches, branchIds, permissions, can, refresh, signOut, updateUser }` |
| `core/i18n.tsx` | `useI18n()` → `{ t, lang, dir, setLang, has }` |
| `core/title.ts` | `usePageTitle(title)`: names the browser tab |
| `core/guards.tsx` | `<RequirePermission permission="…">…</RequirePermission>`: shows "Accès refusé" in place of its content (one permission, or a list of which any one is enough). A route's `permission` field does exactly this; for a button or a column use `can()` |
| `core/registry.ts`, `core/routes.tsx`, `core/router.tsx`, `core/AppShell.tsx`, `core/nav.ts` | discovery, addresses, the frame and the navigation: nothing to call |

Behaviour a module can rely on:

- **Session**: a cookie the browser never reads. Any request answered 401 ends the session in the browser: loaded data is dropped, the person lands on `/sign-in?next=<where they were>` and comes back there after signing in. A module never handles 401.
- **Agency suspended or closed**: any request answered with those codes replaces the application with an explanation page.
- **Password to replace** (`must_change_password`): nothing but the change-password form is shown until it is done.
- **Language**: the user's profile language (`fr`, `ar`, `en`); Arabic turns the whole layout right-to-left through `dir` on `<html>`. A change (user menu, profile page) is saved to the profile and remembered on the device for the sign-in page; a language picked on the sign-in page is carried into the profile at sign-in.
- **Navigation**: built from every module's `nav`, filtered by the user's permissions, grouped in this order: `home`, `sales`, `operations`, `money`, `catalogue`, `quality`, `admin`. Inside a group: by `order` (default 100), then by name. A side column from 960px, a drawer under it.
- **Errors**: a page that throws is replaced by a message inside the shell; a failed lazy import (a new version was deployed) asks to reload.
- **TanStack Query defaults**: `staleTime` 10s; a 4xx is never retried, other failures twice; mutations never retried.
- **Core addresses**: `/sign-in`, `/profile`, `/change-password`, `/print/…`. Everything else belongs to modules.

## Adding a screen module

1. Create `src/modules/<id>/index.tsx` whose default export is `defineModule({…})`. That is the whole registration: no list to edit, and a module touches nothing outside its folder.
2. Declare what the module adds:

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | unique, equal to the folder name; the prefix of the module's i18n keys and query keys |
| `nav` | `NavItem[]` | navigation entries: `{ to, label, icon, permission?, group, order? }` — `label` is an i18n key, `icon` a kit icon name, `permission` one permission or a list (any one is enough) |
| `routes` | `ModuleRoute[]` | pages inside the shell: react-router route objects with paths relative to `/` (`{ path: 'guides/:id', element: <Page /> }`), plus an optional `permission`. Without the permission the user sees "Accès refusé" instead of the page. Children may carry stricter permissions; `lazy` routes work |
| `printRoutes` | `ModuleRoute[]` | pages without the shell, served under `/print/` (`{ path: 'receipts/:id' }` is `/print/receipts/:id`): build them with the kit's `PrintPage` |
| `home` | `boolean` | this module provides the first page: one of its routes is `{ index: true, element: <Dashboard /> }`. Only one module should say so; an index route from any other module is ignored. Without a home module the shell shows a greeting and the sections the user may open. A `nav` entry with `to: '/'` replaces the shell's own "Accueil" entry |
| `i18n` | `{ fr, ar, en }` | the module's texts. French is the source; give all three |

3. Follow the rules of the screens:
   - Every visible string goes through `t('…')`. Reuse the kit's `common.*` words and `enumKey(…)` labels (`packages/ui/README.md`) before adding keys.
   - Data goes through `api` inside TanStack Query hooks; query keys start with the module id; a mutation invalidates what it changes.
   - Hide what the user may not do with `can('…')`. The server refuses it anyway: this only keeps dead buttons off the screen.
   - Amounts are integers in minor units, shown with `<Money>` and typed with `<MoneyInput>`; dates are `'YYYY-MM-DD'` strings, shown with `<DateText>`.
   - Say every failure: `toast.error(error)` or `<QueryState>`; show a 400 `validation` under its fields with `error.fieldErrors`. A rule code of your endpoints gets its sentence by declaring `error.<code>` in the module's dictionary.
   - Build screens from `@voyage/ui` only. If a screen needs CSS of its own, import a stylesheet from the module's folder, prefix its classes with the module id, use the `--bv-*` tokens and logical properties (`margin-inline-start`, `padding-inline`, `text-align: start`) so Arabic works.
   - For a POST that must never happen twice (a payment, a booking), create a key once per form with `newIdempotencyKey()` and pass it as `{ idempotencyKey }`.

## A complete example: two screens

A module `guides` (the guides who travel with groups) with a list and a form. It is an illustration: no such endpoint ships, and this folder is not in the repository. The five files below type-check against the shell as written.

`src/modules/guides/index.tsx` — the declaration:

```tsx
import { defineModule } from '../../core/module';
import { GuideFormPage } from './GuideFormPage';
import { GuidesPage } from './GuidesPage';
import { ar, en, fr } from './i18n';

export default defineModule({
  id: 'guides',
  nav: [{ to: '/guides', label: 'guides.nav', icon: 'user-check', permission: 'catalogue.read', group: 'catalogue', order: 40 }],
  routes: [
    { path: 'guides', element: <GuidesPage />, permission: 'catalogue.read' },
    { path: 'guides/new', element: <GuideFormPage />, permission: 'catalogue.write' },
    { path: 'guides/:id', element: <GuideFormPage />, permission: 'catalogue.write' },
  ],
  i18n: { fr, ar, en },
});
```

`src/modules/guides/i18n.ts` — the texts (`typeof fr` makes a missing Arabic or English key a type error; `#one` / `#other` are plural forms chosen by `count`):

```ts
// French is the source; every key exists in the three languages. Keys start with the module id.
export const fr = {
  'guides.nav': 'Accompagnateurs',
  'guides.title': 'Accompagnateurs',
  'guides.subtitle': 'Les guides qui accompagnent vos groupes.',
  'guides.new': 'Nouvel accompagnateur',
  'guides.edit': "Modifier l'accompagnateur",
  'guides.search': 'Rechercher par nom ou téléphone',
  'guides.empty': 'Aucun accompagnateur pour l’instant',
  'guides.empty_hint': 'Ajoutez le premier pour pouvoir l’affecter à un départ.',
  'guides.count#one': '{count} accompagnateur',
  'guides.count#other': '{count} accompagnateurs',
  'guides.field.language': 'Langue parlée',
  'guides.field.daily_rate': 'Tarif journalier',
  'guides.field.available_from': 'Disponible à partir du',
  'guides.field.active': 'Peut être affecté à un départ',
  'guides.name_required': 'Saisissez le nom complet (2 caractères au moins).',
  'guides.rate_invalid': 'Ce montant n’est pas valide.',
  'error.guide_in_use': 'Cet accompagnateur est affecté à {count} départ(s) à venir : il ne peut pas être désactivé.',
};

export const ar: typeof fr = {
  'guides.nav': 'المرافقون',
  'guides.title': 'المرافقون',
  'guides.subtitle': 'المرشدون الذين يرافقون مجموعاتكم.',
  'guides.new': 'مرافق جديد',
  'guides.edit': 'تعديل المرافق',
  'guides.search': 'البحث بالاسم أو الهاتف',
  'guides.empty': 'لا يوجد مرافقون حاليًا',
  'guides.empty_hint': 'أضف أول مرافق لتتمكن من تعيينه لرحلة.',
  'guides.count#one': 'مرافق واحد',
  'guides.count#other': '{count} مرافقين',
  'guides.field.language': 'اللغة',
  'guides.field.daily_rate': 'التعريفة اليومية',
  'guides.field.available_from': 'متاح ابتداءً من',
  'guides.field.active': 'يمكن تعيينه لرحلة',
  'guides.name_required': 'أدخل الاسم الكامل (حرفان على الأقل).',
  'guides.rate_invalid': 'هذا المبلغ غير صالح.',
  'error.guide_in_use': 'هذا المرافق معيَّن لـ {count} رحلة قادمة: لا يمكن تعطيله.',
};

export const en: typeof fr = {
  'guides.nav': 'Guides',
  'guides.title': 'Guides',
  'guides.subtitle': 'The guides who travel with your groups.',
  'guides.new': 'New guide',
  'guides.edit': 'Edit guide',
  'guides.search': 'Search by name or phone',
  'guides.empty': 'No guide yet',
  'guides.empty_hint': 'Add the first one to assign it to a departure.',
  'guides.count#one': '{count} guide',
  'guides.count#other': '{count} guides',
  'guides.field.language': 'Language spoken',
  'guides.field.daily_rate': 'Daily rate',
  'guides.field.available_from': 'Available from',
  'guides.field.active': 'Can be assigned to a departure',
  'guides.name_required': 'Enter the full name (at least 2 characters).',
  'guides.rate_invalid': 'This amount is not valid.',
  'error.guide_in_use': 'This guide is assigned to {count} coming departure(s) and cannot be switched off.',
};
```

`src/modules/guides/data.ts` — the requests:

```ts
// The module's requests, as TanStack Query hooks. Query keys start with the module id.
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Locale } from '@voyage/shared';
import { api, type ListResult } from '../../core/api';

export interface Guide {
  id: string;
  full_name: string;
  phone: string | null;
  language: Locale;
  daily_rate_minor: number | null;
  available_from: string | null;
  is_active: boolean;
}

export type GuideInput = Omit<Guide, 'id'>;

export interface GuideFilters {
  search: string;
  limit: number;
  offset: number;
}

export function useGuides(filters: GuideFilters) {
  return useQuery({
    queryKey: ['guides', 'list', filters],
    queryFn: ({ signal }) => api.get<ListResult<Guide>>('/guides', { query: { ...filters }, signal }),
    // The rows of the last page stay (dimmed by the Table) while the next page loads.
    placeholderData: keepPreviousData,
  });
}

export function useGuide(id: string | undefined) {
  return useQuery({
    queryKey: ['guides', 'one', id],
    queryFn: ({ signal }) => api.get<Guide>(`/guides/${id}`, { signal }),
    enabled: id !== undefined,
  });
}

export function useSaveGuide(id: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: GuideInput) => (id === undefined ? api.post<Guide>('/guides', input) : api.patch<Guide>(`/guides/${id}`, input)),
    // Everything this change can show up in: the lists and the record itself.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['guides'] }),
  });
}
```

`src/modules/guides/GuidesPage.tsx` — the list: search, table (stacked cards on phones), pagination, loading / empty / failure states:

```tsx
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Card, EmptyState, Money, PageHeader, Pagination, QueryState, SearchInput, StatusPill, Table, enumKey, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useGuides, type Guide } from './data';

const PAGE_SIZE = 25;

export function GuidesPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const guides = useGuides({ search, limit: PAGE_SIZE, offset });
  const mayEdit = can('catalogue.write');
  usePageTitle(t('guides.title'));

  const columns: Column<Guide>[] = [
    { key: 'full_name', header: t('common.name'), primary: true },
    { key: 'phone', header: t('common.phone'), render: (guide) => (guide.phone ? <span dir="ltr">{guide.phone}</span> : '—'), hideOnNarrow: true },
    { key: 'language', header: t('guides.field.language'), render: (guide) => t(enumKey('locale', guide.language)) },
    { key: 'daily_rate_minor', header: t('guides.field.daily_rate'), numeric: true, render: (guide) => <Money minor={guide.daily_rate_minor} /> },
    {
      key: 'is_active',
      header: t('common.status'),
      render: (guide) => <StatusPill tone={guide.is_active ? 'ok' : 'neutral'}>{t(guide.is_active ? 'common.active' : 'common.inactive')}</StatusPill>,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('guides.title')}
        subtitle={guides.data ? t('guides.count', { count: guides.data.total }) : t('guides.subtitle')}
        actions={
          mayEdit ? (
            <Button variant="primary" icon="add" to="/guides/new">
              {t('guides.new')}
            </Button>
          ) : null
        }
      >
        <SearchInput
          value={search}
          onChange={(value) => {
            setSearch(value);
            setOffset(0);
          }}
          placeholder={t('guides.search')}
          aria-label={t('guides.search')}
        />
      </PageHeader>

      <QueryState
        query={guides}
        isEmpty={(list) => list.total === 0 && search === ''}
        empty={<EmptyState icon="user-check" title={t('guides.empty')} description={mayEdit ? t('guides.empty_hint') : undefined} />}
      >
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={PAGE_SIZE} offset={offset} onChange={setOffset} />}>
            <Table
              caption={t('guides.title')}
              columns={columns}
              rows={list.items}
              rowKey={(guide) => guide.id}
              loading={guides.isFetching}
              onRowClick={mayEdit ? (guide) => navigate(`/guides/${guide.id}`) : undefined}
            />
          </Card>
        )}
      </QueryState>
    </>
  );
}
```

`src/modules/guides/GuideFormPage.tsx` — the form, for both "new" and "edit":

```tsx
import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { LOCALES, type Locale } from '@voyage/shared';
import { ApiError, Button, Card, DateInput, Field, FormGrid, Input, MoneyInput, PageHeader, QueryState, Select, Switch, enumKey, useToast } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useGuide, useSaveGuide, type Guide, type GuideInput } from './data';

const EMPTY: GuideInput = { full_name: '', phone: null, language: 'ar', daily_rate_minor: null, available_from: null, is_active: true };

/** One page for both "new" (/guides/new) and "edit" (/guides/:id). */
export function GuideFormPage() {
  const { id } = useParams();
  const { t } = useI18n();
  const guide = useGuide(id);
  const title = t(id === undefined ? 'guides.new' : 'guides.edit');
  usePageTitle(title);

  return (
    <>
      <PageHeader title={title} back={{ to: '/guides', label: t('guides.title') }} />
      {id === undefined ? <GuideForm initial={EMPTY} /> : <QueryState query={guide}>{(loaded) => <GuideForm key={loaded.id} id={loaded.id} initial={loaded} />}</QueryState>}
    </>
  );
}

function GuideForm({ id, initial }: { id?: string; initial: GuideInput | Guide }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const toast = useToast();
  const save = useSaveGuide(id);
  const [values, setValues] = useState<GuideInput>(initial);
  const [rateInvalid, setRateInvalid] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const set = <K extends keyof GuideInput>(name: K, value: GuideInput[K]) => {
    setValues((before) => ({ ...before, [name]: value }));
    setErrors((before) => ({ ...before, [name]: '' }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (values.full_name.trim().length < 2) found.full_name = t('guides.name_required');
    if (rateInvalid) found.daily_rate_minor = t('guides.rate_invalid');
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    save.mutate(
      { ...values, full_name: values.full_name.trim() },
      {
        onSuccess: () => {
          toast.success(t(id === undefined ? 'common.created' : 'common.saved'));
          navigate('/guides');
        },
        onError: (error) => {
          // A 400 "validation" names the fields; anything else (a rule, the network) is said in a toast,
          // translated when the dictionary knows `error.<code>`.
          const fields = error instanceof ApiError ? error.fieldErrors : {};
          if (Object.keys(fields).length > 0) setErrors(fields);
          else toast.error(error);
        },
      },
    );
  };

  return (
    <Card>
      <form className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('common.full_name')} error={errors.full_name} required>
            <Input value={values.full_name} onValueChange={(value) => set('full_name', value)} maxLength={120} autoFocus={id === undefined} />
          </Field>
          <Field label={t('common.phone')} error={errors.phone}>
            <Input type="tel" dir="ltr" value={values.phone ?? ''} onValueChange={(value) => set('phone', value === '' ? null : value)} maxLength={40} />
          </Field>
          <Field label={t('guides.field.language')} error={errors.language} required>
            <Select<Locale> options={LOCALES.map((value) => ({ value, label: t(enumKey('locale', value)) }))} value={values.language} onChange={(value) => value !== '' && set('language', value)} />
          </Field>
          <Field label={t('guides.field.daily_rate')} error={errors.daily_rate_minor}>
            <MoneyInput value={values.daily_rate_minor} onChange={(minor) => set('daily_rate_minor', minor)} onValidityChange={setRateInvalid} />
          </Field>
          <Field label={t('guides.field.available_from')} error={errors.available_from}>
            <DateInput value={values.available_from} onChange={(day) => set('available_from', day === '' ? null : day)} />
          </Field>
          <Field label={t('common.status')} group span="full">
            <Switch checked={values.is_active} onChange={(checked) => set('is_active', checked)} label={t('guides.field.active')} />
          </Field>
        </FormGrid>
        <div className="bv-row bv-row--end">
          <Button variant="ghost" to="/guides">
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
```

What the example shows, in order: registration and guarded routes · a navigation entry only users with `catalogue.read` see · a primary action hidden without `catalogue.write` · `QueryState` for the three states of a load · `keepPreviousData` with the table's `loading` so paging does not flash · client checks before the request, server field errors after it · a module rule code (`guide_in_use`) translated through the dictionary, with its `details.count` filled in · invalidation after a write.

## Print pages

```tsx
printRoutes: [{ path: 'guides/:id/card', element: <GuideCardPrint />, permission: 'catalogue.read' }],   // → /print/guides/:id/card
```

The page renders the kit's `<PrintPage agency={…} title="…">`, which brings the toolbar with "Imprimer" (it calls `window.print()`), the letterhead and the A4 print CSS. Open it with `<Button to="/print/guides/12/card" icon="print">`.

## Installable app

`public/manifest.webmanifest` and `public/sw.js` make the application installable. The service worker stores the build files (listed in `/build-files.json`, so that a page never opened before still opens offline). `/api` always goes to the network and no answer of the server is ever stored by it. For a few seconds after the reload button it holds the launch key, in memory only (`packages/ui/src/lib/launch.ts`).
