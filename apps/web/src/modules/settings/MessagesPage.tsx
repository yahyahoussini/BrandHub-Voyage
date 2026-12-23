// /settings/messages — the agency's own wording of the five WhatsApp messages, in the three languages. A text left
// empty keeps the product's wording. The checks are the server's (unknown value, brackets, length), made here first so
// the agent sees the fault beside the text. The messages themselves are prepared in the messages module.
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  LOCALES,
  WHATSAPP_DEFAULT_TEXTS,
  WHATSAPP_MESSAGE_KINDS,
  WHATSAPP_PLACEHOLDERS,
  WHATSAPP_TEMPLATE_MAX,
  bracketsBalanced,
  fillWhatsappText,
  formatMoney,
  unknownPlaceholders,
  type Locale,
  type WhatsappMessageKind,
  type WhatsappTemplates,
  type WhatsappValueName,
} from '@voyage/shared';
import { Alert, Button, Card, Field, PageHeader, QueryState, Select, Textarea, enumKey, useErrorText, useToast, type Translate } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useAgency, useSaveAgency, type Agency } from './data';
import { Ltr, SettingsNav } from './parts';
import './settings.css';

type Draft = Record<WhatsappMessageKind, Record<Locale, string>>;

/** The stored wording as the form holds it: an empty text where the agency wrote none. */
function draftOf(stored: WhatsappTemplates | undefined): Draft {
  const draft = {} as Draft;
  for (const kind of WHATSAPP_MESSAGE_KINDS) draft[kind] = { fr: stored?.[kind]?.fr ?? '', ar: stored?.[kind]?.ar ?? '', en: stored?.[kind]?.en ?? '' };
  return draft;
}

/** What the server stores: only the texts the agency wrote. */
function templatesOf(draft: Draft): WhatsappTemplates {
  const templates: WhatsappTemplates = {};
  for (const kind of WHATSAPP_MESSAGE_KINDS) {
    const texts: Partial<Record<Locale, string>> = {};
    for (const locale of LOCALES) {
      const text = draft[kind][locale].trim();
      if (text !== '') texts[locale] = text;
    }
    if (Object.keys(texts).length > 0) templates[kind] = texts;
  }
  return templates;
}

function problemOf(kind: WhatsappMessageKind, text: string, t: Translate): string | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (trimmed.length > WHATSAPP_TEMPLATE_MAX) return t('settings.messages.error.too_long', { max: WHATSAPP_TEMPLATE_MAX });
  const unknown = unknownPlaceholders(kind, trimmed);
  if (unknown.length > 0) return t('settings.messages.error.unknown', { names: unknown.map((name) => `{${name}}`).join(' ') });
  if (!bracketsBalanced(trimmed)) return t('settings.messages.error.brackets');
  return null;
}

// Fictional values for the preview, in the language of the message (not of the screen).
const SAMPLE: Record<Locale, Omit<Record<WhatsappValueName, string>, 'agence' | 'telephone_agence' | 'solde'>> = {
  fr: {
    prenom: 'Fatima',
    nom: 'El Amrani',
    voyage: 'Omra Ramadan',
    date_depart: '12/03/2027',
    date_retour: '26/03/2027',
    documents: 'Passeport, Photo d’identité',
    date_limite: '20/02/2027',
    dossier: 'BV-2027-0042',
    echeance: '01/03/2027',
    date_reunion: '05/03/2027',
    heure_reunion: '18:00',
    lieu_reunion: 'à l’agence',
    programme: 'Vol AT 230 CMN → JED, le 12/03/2027 à 14:30\nMakkah : Hôtel Exemple, du 12/03/2027 au 22/03/2027 (10 nuits)\nRetour le 26/03/2027',
    point_rdv: 'Aéroport, terminal 2',
    numero_visa: '6012345678',
  },
  ar: {
    prenom: 'فاطمة',
    nom: 'العمراني',
    voyage: 'عمرة رمضان',
    date_depart: '12/03/2027',
    date_retour: '26/03/2027',
    documents: 'جواز السفر، صورة شخصية',
    date_limite: '20/02/2027',
    dossier: 'BV-2027-0042',
    echeance: '01/03/2027',
    date_reunion: '05/03/2027',
    heure_reunion: '18:00',
    lieu_reunion: 'في الوكالة',
    programme: 'الرحلة AT 230 CMN → JED، يوم 12/03/2027 على الساعة 14:30\nمكة المكرمة: فندق نموذجي، من 12/03/2027 إلى 22/03/2027 (10 ليال)\nالعودة يوم 26/03/2027',
    point_rdv: 'المطار، المحطة 2',
    numero_visa: '6012345678',
  },
  en: {
    prenom: 'Fatima',
    nom: 'El Amrani',
    voyage: 'Ramadan Umrah',
    date_depart: '12/03/2027',
    date_retour: '26/03/2027',
    documents: 'Passport, ID photo',
    date_limite: '20/02/2027',
    dossier: 'BV-2027-0042',
    echeance: '01/03/2027',
    date_reunion: '05/03/2027',
    heure_reunion: '18:00',
    lieu_reunion: 'at the agency',
    programme: 'Flight AT 230 CMN → JED, on 12/03/2027 at 14:30\nMakkah: Sample Hotel, from 12/03/2027 to 22/03/2027 (10 nights)\nReturn on 26/03/2027',
    point_rdv: 'Airport, terminal 2',
    numero_visa: '6012345678',
  },
};

export function MessagesPage() {
  const { t } = useI18n();
  const agency = useAgency();
  usePageTitle(t('settings.messages.title'));

  return (
    <>
      <PageHeader title={t('settings.messages.title')} subtitle={t('settings.messages.subtitle')}>
        <SettingsNav />
      </PageHeader>
      <QueryState
        query={agency}
        renderError={(_error, retry) => (
          <Alert tone="danger" actions={<Button onClick={retry}>{t('common.retry')}</Button>}>
            {t('settings.messages.load_failed')}
          </Alert>
        )}
      >
        {(data) => <Editor agency={data} />}
      </QueryState>
    </>
  );
}

function Editor({ agency }: { agency: Agency }) {
  const { t } = useI18n();
  const { refresh } = useAuth();
  const toast = useToast();
  const say = useErrorText();
  const save = useSaveAgency();
  const queryClient = useQueryClient();
  const formRef = useRef<HTMLFormElement>(null);
  const baseline = useMemo(() => draftOf(agency.settings.whatsapp_templates), [agency]);
  const [draft, setDraft] = useState<Draft>(baseline);
  const [kind, setKind] = useState<WhatsappMessageKind>('missing_documents');
  const [failure, setFailure] = useState<string | null>(null);
  const [refused, setRefused] = useState(0);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);

  // After a refusal the first text at fault takes the focus: it may be in a message that is not on screen.
  useEffect(() => {
    if (refused > 0) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refused]);

  const set = (locale: Locale, text: string) => {
    setDraft((before) => ({ ...before, [kind]: { ...before[kind], [locale]: text } }));
    setFailure(null);
  };

  const sample = (locale: Locale): Record<string, string> => ({
    ...SAMPLE[locale],
    agence: agency.trade_name,
    telephone_agence: agency.phone ?? '',
    solde: formatMoney(450_000, agency.default_currency),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const faulty = WHATSAPP_MESSAGE_KINDS.find((one) => LOCALES.some((locale) => problemOf(one, draft[one][locale], t) !== null));
    if (faulty) {
      // Show the message that holds the fault, then put the focus on it.
      setKind(faulty);
      setFailure(t('settings.messages.fix_first'));
      setRefused((count) => count + 1);
      return;
    }
    if (!dirty) {
      toast.info(t('settings.agency.nothing_changed'));
      return;
    }
    save.mutate(
      { settings: { whatsapp_templates: templatesOf(draft) } },
      {
        onSuccess: (saved) => {
          setDraft(draftOf(saved.settings.whatsapp_templates));
          setFailure(null);
          toast.success(t('common.saved'));
          // The session carries the agency's rules, and messages already prepared on another page used the old wording.
          void refresh();
          void queryClient.invalidateQueries({ queryKey: ['messages'] });
        },
        onError: (error) => setFailure(say(error)),
      },
    );
  };

  return (
    <form ref={formRef} onSubmit={submit} noValidate className="bv-stack">
      <Alert tone="info">{t('settings.messages.intro')}</Alert>
      {failure ? <Alert tone="danger">{failure}</Alert> : null}

      <Card>
        <Field label={t('settings.messages.kind')}>
          <Select
            value={kind}
            onChange={(value) => {
              if (value !== '') setKind(value);
            }}
            options={WHATSAPP_MESSAGE_KINDS.map((value) => {
              const label = t(enumKey('whatsapp_message_kind', value));
              const own = LOCALES.some((locale) => draft[value][locale].trim() !== '');
              return { value, label: own ? t('settings.messages.kind_own', { label }) : label };
            })}
          />
        </Field>
      </Card>

      <Card title={t('settings.messages.values')} subtitle={t('settings.messages.values_hint', { example: '{prenom}' })}>
        <ul className="settings-values">
          {WHATSAPP_PLACEHOLDERS[kind].map((name) => (
            <li key={name}>
              <code>
                <Ltr>{`{${name}}`}</Ltr>
              </code>{' '}
              {t(enumKey('whatsapp_value', name))}
            </li>
          ))}
        </ul>
      </Card>

      {LOCALES.map((locale) => {
        const text = draft[kind][locale];
        const product = WHATSAPP_DEFAULT_TEXTS[kind][locale];
        const problem = problemOf(kind, text, t);
        const empty = text.trim() === '';
        const language = t(enumKey('locale', locale));
        const preview = problem === null ? fillWhatsappText(empty ? product : text.trim(), sample(locale)).body : null;
        return (
          <Card key={`${kind}:${locale}`} title={t('settings.messages.text', { language })}>
            <div className="bv-stack">
              <Field label={t('settings.messages.text', { language })} hideLabel error={problem ?? undefined}>
                <Textarea
                  value={text}
                  onValueChange={(value) => set(locale, value)}
                  rows={5}
                  dir={locale === 'ar' ? 'rtl' : 'ltr'}
                  lang={locale}
                  invalid={problem !== null}
                  maxLength={WHATSAPP_TEMPLATE_MAX + 200}
                />
              </Field>
              {empty ? (
                <div>
                  <p className="bv-muted settings-wording__caption">{t('settings.messages.product')}</p>
                  <p className="settings-wording__text" dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale}>
                    {product}
                  </p>
                </div>
              ) : null}
              <div>
                {empty ? (
                  <Button size="sm" onClick={() => set(locale, product)}>
                    {t('settings.messages.start_from_product')}
                  </Button>
                ) : (
                  <Button size="sm" onClick={() => set(locale, '')}>
                    {t('settings.messages.use_product')}
                  </Button>
                )}
              </div>
              {preview !== null ? (
                <div>
                  <p className="bv-muted settings-wording__caption">{t('settings.messages.preview')}</p>
                  <p className="settings-wording__text settings-wording__text--preview" dir={locale === 'ar' ? 'rtl' : 'ltr'} lang={locale}>
                    {preview}
                  </p>
                </div>
              ) : null}
            </div>
          </Card>
        );
      })}

      <div className="settings-wording__bar">
        <Button type="submit" variant="primary" loading={save.isPending}>
          {t('common.save')}
        </Button>
        {dirty ? <span className="bv-muted">{t('settings.messages.unsaved')}</span> : null}
      </div>
    </form>
  );
}
