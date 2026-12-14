// One person's passport: where it is now and every hand-over since the agency first took it in, newest first.
// Each line of a hand-over leads to its slip.
import { AppLink, DateText, DescriptionList, Drawer, EmptyState, QueryState, StatusPill, enumKey, useI18n } from '@voyage/ui';
import { useCustodyHistory, type CustodyHistory } from './data';
import { HAS_SLIP, HOLDER_ICON, HOLDER_TONE, personName, personNameAr, slipPath } from './passport-lib';

export function CustodyDrawer({ personId, onClose }: { personId: string | null; onClose: () => void }) {
  const { t } = useI18n();
  const history = useCustodyHistory(personId);
  return (
    <Drawer open={personId !== null} onClose={onClose} title={history.data ? personName(history.data.person) : t('visa.passports.history.title')} description={t('visa.passports.history.title')} size="md">
      {personId !== null ? <QueryState query={history}>{(loaded) => <History history={loaded} />}</QueryState> : null}
    </Drawer>
  );
}

function History({ history }: { history: CustodyHistory }) {
  const { t } = useI18n();
  const { person, current, items } = history;
  const nameAr = personNameAr(person);
  return (
    <div className="bv-stack bv-stack--lg">
      {nameAr ? (
        <p className="bv-muted" dir="rtl" lang="ar">
          {nameAr}
        </p>
      ) : null}
      <DescriptionList
        items={[
          {
            label: t('visa.passports.col.where'),
            value: (
              <StatusPill tone={HOLDER_TONE[current.holder]} icon={HOLDER_ICON[current.holder]}>
                {t(`visa.passports.holder.${current.holder}`)}
              </StatusPill>
            ),
          },
          ...(current.holder === 'agency' ? [{ label: t('visa.passports.form.place'), value: current.location ?? t('visa.passports.no_place') }] : []),
          ...(current.counterparty && (current.holder === 'partner' || current.holder === 'guide') ? [{ label: t('visa.passports.col.with'), value: current.counterparty }] : []),
          ...(person.phone ? [{ label: t('common.phone'), value: <span dir="ltr">{person.phone}</span> }] : []),
        ]}
      />
      {items.length === 0 ? (
        <EmptyState compact icon="passport" title={t('visa.passports.history.empty')} />
      ) : (
        <ol className="visa-custody">
          {items.map((line) => (
            <li key={line.id} className="visa-custody__line">
              <span className="visa-person__name">{t(enumKey('passport_action', line.action))}</span>
              <span className="bv-muted">
                <DateText value={line.at} format="datetime" />
                {line.user_name ? ` · ${line.user_name}` : ''}
              </span>
              {line.counterparty ? <span>{line.counterparty}</span> : null}
              {line.location ? <span>{line.location}</span> : null}
              {line.passport_no ? (
                <span className="bv-muted" dir="ltr">
                  {line.passport_no}
                </span>
              ) : null}
              {line.note ? <span className="bv-muted">{line.note}</span> : null}
              {line.batch_id && HAS_SLIP.includes(line.action) ? <AppLink to={slipPath(line.batch_id)}>{t('visa.passports.slip')}</AppLink> : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
