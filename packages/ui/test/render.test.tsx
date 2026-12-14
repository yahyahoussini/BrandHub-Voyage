// Every component is drawn once on the server renderer: no browser is needed to know that none of them throws,
// and the markup that carries meaning (labels, roles, amounts, direction) is checked where it matters.
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  Alert,
  AppLink,
  AsyncSelect,
  Badge,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DateInput,
  DateText,
  DescriptionList,
  Drawer,
  EmptyState,
  ErrorBoundary,
  ErrorPanel,
  Field,
  FileButton,
  FormGrid,
  I18nProvider,
  ICON_NAMES,
  Icon,
  IconButton,
  Input,
  KitProvider,
  KpiTile,
  LockScreen,
  Menu,
  Modal,
  Money,
  MoneyInput,
  PageBreak,
  PageHeader,
  Pagination,
  PasswordInput,
  PrintPage,
  PrintSignatures,
  QueryState,
  SearchInput,
  Section,
  Segmented,
  Select,
  Skeleton,
  Spinner,
  StatusPill,
  Stepper,
  Switch,
  TabPanel,
  Tabs,
  Table,
  Textarea,
  isIconName,
  useI18n,
  type AppLinkProps,
  type Column,
  type Lang,
  type QueryLike,
} from '../src/index';

function TestLink({ to, ...rest }: AppLinkProps) {
  return <a data-router-link href={to} {...rest} />;
}

function draw(node: ReactNode, lang: Lang = 'fr'): string {
  return renderToStaticMarkup(
    <I18nProvider lang={lang} onLangChange={() => undefined} dictionaries={[{ fr: { 'x.title': 'Hôtels' }, ar: { 'x.title': 'الفنادق' } }]}>
      <KitProvider link={TestLink}>{node}</KitProvider>
    </I18nProvider>,
  );
}

interface Row {
  id: string;
  name: string;
  rate_minor: number;
}
const ROWS: Row[] = [
  { id: 'h1', name: 'Dar Al Tawhid', rate_minor: 125000 },
  { id: 'h2', name: 'Swissôtel Makkah', rate_minor: 98050 },
];
const COLUMNS: Column<Row>[] = [
  { key: 'name', header: 'Nom', primary: true },
  { key: 'rate', header: 'Tarif', numeric: true, render: (row) => <Money minor={row.rate_minor} /> },
];

function query<T>(over: Partial<QueryLike<T>>): QueryLike<T> {
  return { data: undefined, error: null, isPending: false, isError: false, refetch: () => undefined, ...over };
}

describe('every component draws', () => {
  const cases: Record<string, ReactElement> = {
    Button: (
      <>
        <Button variant="primary" icon="add" loading>
          Ajouter
        </Button>
        <Button to="/hotels/new" trailingIcon="arrow-end" block size="lg">
          Ouvrir
        </Button>
      </>
    ),
    IconButton: <IconButton icon="print" label="Imprimer" />,
    Menu: <Menu label="Actions" items={[{ id: 'a', label: 'Modifier', icon: 'edit' }, { type: 'separator' }, { id: 'b', label: 'Supprimer', tone: 'danger', hidden: true }]} />,
    FileButton: <FileButton onFile={() => undefined} capture="environment" />,
    AppLink: <AppLink to="/bookings/1">BV-2027-00042</AppLink>,
    Field: (
      <FormGrid columns={3}>
        <Field label="Nom" hint="Tel qu'il figure sur le passeport" required>
          <Input value="Bennani" onValueChange={() => undefined} leading={<Icon name="user" />} />
        </Field>
        <Field label="Notes" error="Trop long" span="full">
          <Textarea value="" onValueChange={() => undefined} />
        </Field>
        <Field label="Mot de passe" hideLabel>
          <PasswordInput value="" onValueChange={() => undefined} />
        </Field>
      </FormGrid>
    ),
    Select: <Select value="" onChange={() => undefined} placeholder="Choisir…" options={[{ value: 'BB', label: 'Petit déjeuner' }]} />,
    AsyncSelect: <AsyncSelect<Row> value={ROWS[0] ?? null} onChange={() => undefined} load={async () => ROWS} getKey={(row) => row.id} getLabel={(row) => row.name} onCreate={() => undefined} />,
    Checkbox: (
      <>
        <Checkbox checked onChange={() => undefined} label="Avec visa" description="Frais en sus" />
        <Checkbox checked={false} indeterminate onChange={() => undefined} aria-label="Tout sélectionner" />
        <Switch checked onChange={() => undefined} label="Actif" />
      </>
    ),
    Segmented: (
      <Field label="Type" group>
        <Segmented value="umrah" onChange={() => undefined} options={[{ value: 'umrah', label: 'Omra', icon: 'umrah' }, { value: 'tour', label: 'Voyage organisé' }]} />
      </Field>
    ),
    DateInput: <DateInput value="2027-02-10" onChange={() => undefined} min="2027-01-01" />,
    MoneyInput: <MoneyInput value={125000} onChange={() => undefined} />,
    SearchInput: <SearchInput value="makkah" onChange={() => undefined} placeholder="Rechercher" />,
    PageHeader: (
      <PageHeader title="Hôtels" subtitle="12 hôtels" back={{ to: '/', label: 'Accueil' }} meta={<StatusPill tone="ok">Actif</StatusPill>} actions={<Button variant="primary">Nouveau</Button>}>
        <Tabs aria-label="Sections" idBase="t" value="a" onChange={() => undefined} tabs={[{ id: 'a', label: 'Lignes' }, { id: 'b', label: 'Paiements', badge: <Badge tone="danger">2</Badge>, icon: 'payment' }]} />
      </PageHeader>
    ),
    TabPanel: (
      <>
        <TabPanel idBase="t" id="a" value="a">
          Lignes
        </TabPanel>
        <TabPanel idBase="t" id="b" value="a">
          Paiements
        </TabPanel>
      </>
    ),
    Card: (
      <Card title="Voyageurs" subtitle="4 personnes" actions={<Button size="sm">Ajouter</Button>} footer="Pied" soft padding="sm">
        <Section title="Chambres" description="Par hôtel" actions={<Button>Répartir</Button>}>
          Contenu
        </Section>
      </Card>
    ),
    DescriptionList: <DescriptionList columns={3} layout="inline" items={[{ label: 'Téléphone', value: '+212 600 000 000' }, { label: 'Adresse', value: null, wide: true }, { label: 'Caché', value: 'x', hidden: true }]} />,
    KpiTile: (
      <>
        <KpiTile label="Encaissé ce mois" value={<Money minor={4500000} decimals={false} />} hint="12 reçus" icon="cash" tone="ok" to="/payments" />
        <KpiTile label="En retard" value={3} loading />
      </>
    ),
    Stepper: <Stepper current="rooms" onStepClick={() => undefined} steps={[{ id: 'customer', label: 'Client' }, { id: 'rooms', label: 'Chambres', description: 'Par hôtel' }, { id: 'payment', label: 'Paiement' }]} />,
    Table: <Table caption="Hôtels" columns={COLUMNS} rows={ROWS} rowKey={(row) => row.id} onRowClick={() => undefined} selectedKey="h2" dense footer={<tr><td colSpan={2}>Total</td></tr>} />,
    TableLoading: <Table columns={COLUMNS} rows={undefined} rowKey={(row) => row.id} loading />,
    TableEmpty: <Table columns={COLUMNS} rows={[]} rowKey={(row) => row.id} />,
    Pagination: <Pagination total={120} limit={25} offset={50} onChange={() => undefined} pageSizes={[25, 50]} onLimitChange={() => undefined} />,
    Money: (
      <>
        <Money minor={125000} strong />
        <Money minor={-500} tone="danger" />
        <Money minor={2000} signed currency="SAR" />
        <Money minor={null} />
      </>
    ),
    DateText: (
      <>
        <DateText value="2027-02-10" />
        <DateText value="2027-02-10T09:30:00Z" format="datetime" />
        <DateText value={null} />
      </>
    ),
    StatusPill: (
      <>
        <StatusPill tone="warn">Option</StatusPill>
        <StatusPill tone="paper" icon="cheque" solid>
          Chèque
        </StatusPill>
        <Badge>3</Badge>
      </>
    ),
    Feedback: (
      <>
        <Alert tone="warn" title="Solde dû" actions={<Button>Encaisser</Button>} onDismiss={() => undefined}>
          Avant le 10 février
        </Alert>
        <EmptyState title="Aucun hôtel" description="Ajoutez le premier" action={<Button>Ajouter</Button>} compact />
        <Spinner />
        <Skeleton lines={3} />
        <Skeleton variant="block" height={80} />
      </>
    ),
    QueryLoading: <QueryState query={query<Row[]>({ isPending: true })}>{(rows) => rows.length}</QueryState>,
    QueryError: <QueryState query={query<Row[]>({ isError: true, error: new Error('boom') })}>{(rows) => rows.length}</QueryState>,
    QueryEmpty: (
      <QueryState query={query<Row[]>({ data: [] })} isEmpty={(rows) => rows.length === 0} empty={<EmptyState title="Rien" />}>
        {(rows) => rows.length}
      </QueryState>
    ),
    QueryData: <QueryState query={query<Row[]>({ data: ROWS })}>{(rows) => <p>{rows.length} hôtels</p>}</QueryState>,
    ErrorBoundary: (
      <ErrorBoundary>
        <ErrorPanel message="Impossible de charger" onRetry={() => undefined} />
      </ErrorBoundary>
    ),
    // Overlays draw into document.body once open; closed, they must draw nothing and need no browser.
    Overlays: (
      <>
        <Modal open={false} onClose={() => undefined} title="Paiement">
          Corps
        </Modal>
        <Drawer open={false} onClose={() => undefined} title="Filtres">
          Corps
        </Drawer>
        <ConfirmDialog open={false} title="Annuler ?" onConfirm={() => undefined} onCancel={() => undefined} />
      </>
    ),
    PrintPage: (
      <PrintPage
        agency={{ name: 'Atlas Voyages Essai', legal_name: 'Atlas Voyages SARL', city: 'Casablanca', phone: '+212 500 000 000', licence_type: 'ODV', licence_no: '0000/00', ice: '000000000000000', rc: '00000', if_no: '0000000', patente: '00000000', cnss: '0000000' }}
        title="Reçu de paiement"
        reference="R-2027-00012"
        meta={<DateText value="2027-02-10" />}
        footer="Merci de votre confiance."
        orientation="landscape"
      >
        <p>Contenu</p>
        <PageBreak />
        <PrintSignatures labels={['Le client', "L'agence"]} />
      </PrintPage>
    ),
  };

  for (const [name, element] of Object.entries(cases)) {
    it(name, () => {
      expect(() => draw(element)).not.toThrow();
      expect(() => draw(element, 'ar')).not.toThrow();
    });
  }

  it('has a drawing for every icon name', () => {
    expect(ICON_NAMES.length).toBeGreaterThan(150);
    for (const name of ICON_NAMES) expect(draw(<Icon name={name} />), name).toContain('<svg');
    expect(isIconName('hotel')).toBe(true);
    expect(isIconName('no-such-icon')).toBe(false);
  });
});

describe('markup that carries meaning', () => {
  it('wires a field to its control, hint and error', () => {
    const html = draw(
      <Field label="Nom complet" error="Saisissez le nom" required>
        <Input value="" onValueChange={() => undefined} />
      </Field>,
    );
    const id = /<input[^>]* id="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`for="${id}"`);
    expect(html).toMatch(/<input[^>]* aria-invalid="true"/);
    const describedBy = /<input[^>]* aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(describedBy).toBeTruthy();
    expect(html).toContain(`id="${describedBy}"`);
    expect(html).toContain('Saisissez le nom');
    expect(html).toMatch(/<input[^>]* required=""/);
  });

  it('writes amounts left-to-right with the currency word', () => {
    const html = draw(<Money minor={125000} />, 'ar');
    expect(html).toContain('dir="ltr"');
    expect(html.replace(/\s|&nbsp;/g, ' ')).toContain('1 250,00 DH');
    expect(draw(<Money minor={null} />)).toContain('—');
  });

  it('shows an amount box as text with the unit', () => {
    const html = draw(<MoneyInput value={125000} onChange={() => undefined} />);
    expect(html).toMatch(/value="1 250,00"/);
    expect(html).toContain('inputMode="decimal"');
    expect(html).toContain('DH');
  });

  it('gives an icon-only button a name and keeps decoration silent', () => {
    expect(draw(<IconButton icon="print" label="Imprimer" />)).toMatch(/<button[^>]* aria-label="Imprimer"/);
    expect(draw(<Icon name="hotel" />)).toContain('aria-hidden="true"');
    expect(draw(<Icon name="warning" label="Expire bientôt" />)).toContain('Expire bientôt');
  });

  it('navigates through the application link', () => {
    expect(draw(<Button to="/hotels/new">Nouveau</Button>)).toMatch(/<a[^>]* data-router-link[^>]* href="\/hotels\/new"/);
    expect(draw(<PageHeader title="Hôtel" back={{ to: '/hotels', label: 'Hôtels' }} />)).toContain('href="/hotels"');
  });

  it('keeps table semantics and labels each cell for the stacked layout', () => {
    const html = draw(<Table caption="Hôtels" columns={COLUMNS} rows={ROWS} rowKey={(row) => row.id} />);
    expect(html).toContain('<table');
    expect(html).toContain('Dar Al Tawhid');
    expect(html).toContain('data-label="Tarif"');
    expect((html.match(/<tr/g) ?? []).length).toBe(3);
  });

  it('says a status in words and marks the current tab', () => {
    expect(draw(<StatusPill tone="danger">En retard</StatusPill>)).toContain('En retard');
    const tabs = draw(<Tabs aria-label="Sections" value="b" onChange={() => undefined} tabs={[{ id: 'a', label: 'Lignes' }, { id: 'b', label: 'Paiements' }]} />);
    expect(tabs).toMatch(/role="tablist"/);
    expect(tabs).toMatch(/aria-selected="true"[^>]*>(?:<[^>]+>)*Paiements|Paiements/);
    expect((tabs.match(/aria-selected="true"/g) ?? []).length).toBe(1);
  });

  it('counts pages from total, limit and offset', () => {
    const html = draw(<Pagination total={120} limit={25} offset={50} onChange={() => undefined} />);
    expect(html).toContain('51');
    expect(html).toContain('75');
    expect(html).toContain('120');
    expect(draw(<Pagination total={10} limit={25} offset={0} onChange={() => undefined} />)).toBe('');
  });

  it('translates in the provider language and falls back to French', () => {
    function Probe() {
      const { t, dir, lang } = useI18n();
      return (
        <p data-dir={dir} data-lang={lang}>
          {t('x.title')}|{t('common.save')}|{t('x.none')}
        </p>
      );
    }
    expect(draw(<Probe />, 'ar')).toContain('data-dir="rtl"');
    expect(draw(<Probe />, 'ar')).toContain('الفنادق|حفظ|x.none');
    expect(draw(<Probe />, 'en')).toContain('Hôtels|Save|x.none');
  });

  it('prints the agency identifiers on a document', () => {
    const html = draw(
      <PrintPage agency={{ name: 'Atlas Voyages Essai', ice: '000000000000000', licence_type: 'ODV', licence_no: '0000/00' }} title="Reçu de paiement" reference="R-2027-00012">
        <p>Contenu</p>
      </PrintPage>,
    );
    expect(html).toContain('Atlas Voyages Essai');
    expect(html).toContain('Reçu de paiement');
    expect(html).toContain('R-2027-00012');
    expect(html).toContain('000000000000000');
    expect(html).toContain('0000/00');
  });
});

describe('lock screen', () => {
  const lock = (lang: Lang = 'fr') => draw(<LockScreen onUnlock={async () => undefined} onSignOut={() => undefined} />, lang);

  it('shows nothing before a key or a click: no name, no button, no sentence', () => {
    const html = lock();
    expect(html).toContain('class="bv-lock"');
    expect(html).toContain('data-shown="false"');
    expect(html).not.toMatch(/BrandHub|Voyage|Back office/i);
    expect(html).not.toContain('<button');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<svg');
    // The only text on the page is what a screen reader calls the box.
    expect(html.replace(/<[^>]*>/g, '').trim()).toBe('');
  });

  it('has the password box ready, and a remembered password is not put in it', () => {
    const inputs = lock().match(/<input[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toContain('type="password"');
    expect(inputs[0]).toContain('autoComplete="new-password"');
    expect(inputs[0]).toContain('aria-label="Mot de passe"');
    expect(lock('ar')).toContain('aria-label="كلمة المرور"');
    expect(lock('en')).toContain('aria-label="Password"');
  });
});
