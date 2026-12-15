// Roll calls on the guide's phone: the list of calls, starting one (airport, bus, hotel, other), and the call itself,
// a list of big rows: tap a name when the person is here, tap again to undo, call the missing in one press.
import { useState, type FormEvent } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  FormGrid,
  IconButton,
  Input,
  Modal,
  QueryState,
  Segmented,
  Select,
  formatDate,
  isApiError,
  useConfirm,
  useToast,
} from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import {
  useCloseRollCall,
  useRollCall,
  useStartRollCall,
  type FieldPageData,
  type MarkStatus,
  type RollCall,
  type RollCallEntry,
  type RollCallKind,
  type RollCallSummary,
} from './data';
import { arabicName, latinName, telHref, useMarkQueue, useSay } from './lib';

export function RollCallsTab({ data, editable, openId, onOpen }: { data: FieldPageData; editable: boolean; openId: string | null; onOpen: (id: string | null) => void }) {
  const { t } = useI18n();
  const [starting, setStarting] = useState(false);
  if (openId) return <RollCallView key={openId} id={openId} data={data} editable={editable} onBack={() => onOpen(null)} />;
  const open = data.roll_calls.filter((call) => !call.closed_at);
  const closed = data.roll_calls.filter((call) => call.closed_at);

  return (
    <div className="bv-stack">
      {editable ? (
        <Button variant="primary" icon="add" size="lg" className="field-wide" onClick={() => setStarting(true)}>
          {t('field.calls.start')}
        </Button>
      ) : null}
      {data.roll_calls.length === 0 ? (
        <Card>
          <EmptyState compact icon="users" title={t('field.calls.empty')} description={t('field.calls.empty_hint')} />
        </Card>
      ) : (
        <ul className="field-calls">
          {[...open, ...closed].map((call) => (
            <CallRow key={call.id} call={call} onOpen={() => onOpen(call.id)} />
          ))}
        </ul>
      )}
      {starting ? <StartDialog data={data} onClose={() => setStarting(false)} onStarted={(id) => onOpen(id)} /> : null}
    </div>
  );
}

function CallRow({ call, onOpen }: { call: RollCallSummary; onOpen: () => void }) {
  const { t, lang } = useI18n();
  const missing = call.expected - call.here;
  return (
    <li>
      <button type="button" className="field-call" onClick={onOpen}>
        <span className="field-call__main">
          <strong>{call.label}</strong>
          <span className="field-muted">
            {t(`field.kind.${call.kind}`)} · {t('field.calls.by', { at: formatDate(call.started_at, lang, 'datetime'), by: call.started_by_name ?? '—' })}
          </span>
        </span>
        <span className="field-call__side">
          <Badge tone={call.closed_at ? 'neutral' : 'info'}>{call.closed_at ? t('field.calls.closed') : t('field.calls.in_progress')}</Badge>
          <Badge tone={missing === 0 ? 'ok' : call.closed_at ? 'danger' : 'warn'}>{t('field.calls.count', { here: call.here, expected: call.expected })}</Badge>
        </span>
      </button>
    </li>
  );
}

function StartDialog({ data, onClose, onStarted }: { data: FieldPageData; onClose: () => void; onStarted: (id: string) => void }) {
  const { t, lang } = useI18n();
  const say = useSay();
  const toast = useToast();
  const start = useStartRollCall(data.departure.id);
  const [kind, setKind] = useState<RollCallKind>('airport');
  const [busId, setBusId] = useState('');
  const [stayId, setStayId] = useState('');
  const [groupId, setGroupId] = useState('');
  const [label, setLabel] = useState('');
  const [labelTouched, setLabelTouched] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const busName = (id: string) => {
    const bus = data.buses.find((b) => b.id === id);
    return bus ? ((lang === 'ar' ? bus.label_ar : null) ?? bus.label) : '';
  };
  const suggested = (): string => {
    if (kind === 'bus') return busName(busId);
    if (kind === 'hotel') {
      const stay = data.stays.find((s) => s.id === stayId);
      return stay ? t('field.calls.default.hotel', { city: stay.hotel_name ?? stay.city }) : t('field.kind.hotel');
    }
    return t(`field.calls.default.${kind}`);
  };
  const shownLabel = labelTouched ? label : suggested();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (kind === 'bus' && busId === '') found.bus_id = t('common.field.required');
    if (shownLabel.trim() === '') found.label = t('common.field.required');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure('');
    start.mutate(
      {
        kind,
        label: shownLabel.trim(),
        bus_id: kind === 'bus' ? busId : null,
        stay_id: kind === 'hotel' && stayId !== '' ? stayId : null,
        group_id: kind !== 'bus' && groupId !== '' ? groupId : null,
      },
      {
        onSuccess: (call) => {
          toast.success(t('field.calls.started'));
          onClose();
          onStarted(call.id);
        },
        onError: (error) => {
          if (isApiError(error) && Object.keys(error.fieldErrors).length > 0) setErrors(error.fieldErrors);
          setFailure(say(error));
        },
      },
    );
  };

  const kinds: RollCallKind[] = ['airport', 'bus', 'hotel', 'other'];
  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!start.isPending}
      title={t('field.calls.start_title')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={start.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="field-start-call" icon="users" loading={start.isPending}>
            {t('field.calls.begin')}
          </Button>
        </>
      }
    >
      <form id="field-start-call" className="bv-stack" onSubmit={submit} noValidate>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
        <FormGrid columns={1}>
          <Field label={t('field.calls.kind')} group>
            <Segmented<RollCallKind> block value={kind} onChange={setKind} options={kinds.map((k) => ({ value: k, label: t(`field.kind.${k}`) }))} />
          </Field>
          {kind === 'bus' ? (
            data.buses.length === 0 ? (
              <Alert tone="info">{t('field.calls.no_bus')}</Alert>
            ) : (
              <Field label={t('field.calls.bus')} hint={t('field.calls.bus_hint')} error={errors.bus_id} required>
                <Select value={busId} onChange={setBusId} placeholder={t('common.select')} options={data.buses.map((bus) => ({ value: bus.id, label: busName(bus.id) }))} />
              </Field>
            )
          ) : null}
          {kind === 'hotel' && data.stays.length > 0 ? (
            <Field label={t('field.calls.stay')} hint={t('field.calls.stay_hint')}>
              <Select
                value={stayId}
                onChange={setStayId}
                placeholder={t('field.calls.stay_all')}
                options={data.stays.map((stay) => ({ value: stay.id, label: `${stay.city}${stay.hotel_name ? ` · ${stay.hotel_name}` : ''} · ${formatDate(stay.check_in, lang, 'short')}` }))}
              />
            </Field>
          ) : null}
          {kind !== 'bus' && data.groups.length > 0 ? (
            <Field label={t('field.calls.group')}>
              <Select value={groupId} onChange={setGroupId} placeholder={t('field.calls.group_all')} options={data.groups.map((g) => ({ value: g.id, label: (lang === 'ar' ? g.name_ar : null) ?? g.name }))} />
            </Field>
          ) : null}
          <Field label={t('field.calls.label')} hint={t('field.calls.label_hint')} error={errors.label} required>
            <Input
              value={shownLabel}
              maxLength={80}
              onValueChange={(value) => {
                setLabelTouched(true);
                setLabel(value);
              }}
            />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}

// ── One roll call ──

function RollCallView({ id, data, editable, onBack }: { id: string; data: FieldPageData; editable: boolean; onBack: () => void }) {
  const { t } = useI18n();
  const say = useSay();
  const call = useRollCall(id);
  return (
    <div className="bv-stack">
      <div>
        <Button variant="ghost" icon="arrow-start" onClick={onBack}>
          {t('field.call.back')}
        </Button>
      </div>
      <QueryState
        query={call}
        renderError={(error, retry) => (
          <Alert tone="danger" title={t('field.call.failed')} actions={<Button onClick={retry}>{t('common.retry')}</Button>}>
            {say(error)}
          </Alert>
        )}
      >
        {(loaded) => <CallSheet call={loaded} departureId={data.departure.id} editable={editable} />}
      </QueryState>
    </div>
  );
}

function CallSheet({ call, departureId, editable }: { call: RollCall; departureId: string; editable: boolean }) {
  const { t, lang } = useI18n();
  const say = useSay();
  const toast = useToast();
  const confirm = useConfirm();
  const close = useCloseRollCall(departureId);
  const queue = useMarkQueue(
    call.id,
    departureId,
    (error) => toast.error(t('field.queue.dropped', { reason: say(error) })),
    (n) => toast.info(t('field.queue.kept_newer', { n })),
  );
  const [filter, setFilter] = useState<'all' | 'missing'>('all');
  const open = !call.closed_at;
  const canMark = editable && open;

  const statusOf = (entry: RollCallEntry): MarkStatus => queue.pending.get(entry.traveller_id) ?? entry.status;
  const here = call.entries.filter((e) => statusOf(e) === 'here').length;
  const missing = call.entries.filter((e) => statusOf(e) !== 'here');
  const shown = filter === 'missing' ? missing : call.entries;

  const onClose = async () => {
    const yes = await confirm({
      title: t('field.call.close_title'),
      message: missing.length > 0 ? t('field.call.close_missing', { n: missing.length }) : t('field.call.close_all'),
      confirmLabel: t('field.call.close'),
      confirmIcon: 'check',
    });
    if (!yes) return;
    queue.flush();
    close.mutate(call.id, {
      onSuccess: () => toast.success(t('field.call.closed_toast')),
      onError: (error) => toast.error(say(error)),
    });
  };

  return (
    <div className="bv-stack field-sheet">
      <Card>
        <div className="field-sheet__head">
          <div className="field-name">
            <strong className="field-sheet__title">{call.label}</strong>
            <span className="field-muted">{t(`field.kind.${call.kind}`)}</span>
          </div>
          <div className="field-sheet__score" aria-live="polite">
            <span className="bv-num">{here}</span>
            <span className="field-muted">/{call.expected}</span>
          </div>
        </div>
        {call.closed_at ? (
          <p className="field-muted">{t('field.call.closed_text', { at: formatDate(call.closed_at, lang, 'datetime'), by: call.closed_by_name ?? '—' })}</p>
        ) : canMark ? (
          <p className="field-muted">{t('field.call.tap_hint')}</p>
        ) : null}
      </Card>
      {queue.count > 0 ? (
        <Alert tone="warn" title={t('field.queue.title')} actions={<Button size="sm" onClick={queue.flush}>{t('field.queue.retry')}</Button>}>
          {t('field.queue.waiting', { n: queue.count })} {t('field.queue.leave')}
        </Alert>
      ) : null}
      <Segmented<'all' | 'missing'>
        block
        aria-label={t('field.call.filter')}
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: t('field.call.filter.all', { n: call.entries.length }) },
          { value: 'missing', label: t('field.call.filter.missing', { n: missing.length }) },
        ]}
      />
      {shown.length === 0 ? (
        <Alert tone="ok">{t('field.call.all_here')}</Alert>
      ) : (
        <ul className="field-roll">
          {shown.map((entry) => (
            <RollRow key={entry.traveller_id} entry={entry} status={statusOf(entry)} waiting={queue.pending.has(entry.traveller_id)} canMark={canMark} onMark={(status) => queue.mark(entry.traveller_id, status)} />
          ))}
        </ul>
      )}
      {canMark ? (
        <Button variant="secondary" icon="check" className="field-wide" loading={close.isPending} onClick={onClose}>
          {t('field.call.close')}
        </Button>
      ) : null}
    </div>
  );
}

function RollRow({ entry, status, waiting, canMark, onMark }: { entry: RollCallEntry; status: MarkStatus; waiting: boolean; canMark: boolean; onMark: (status: MarkStatus) => void }) {
  const { t, lang } = useI18n();
  const name = latinName(entry);
  const ar = arabicName(entry);
  const tone = status === 'here' ? 'ok' : status === 'absent' ? 'danger' : 'neutral';
  return (
    <li className={`field-roll__row is-${status}`}>
      <button
        type="button"
        className="field-roll__tap"
        disabled={!canMark}
        aria-pressed={status === 'here'}
        aria-label={status === 'here' ? t('field.call.toggle_back', { name }) : t('field.call.toggle_here', { name })}
        onClick={() => onMark(status === 'here' ? 'waiting' : 'here')}
      >
        <span className="field-name">
          <strong dir="ltr">{name}</strong>
          {ar ? (
            <span dir="rtl" lang="ar">
              {ar}
            </span>
          ) : null}
          <span className="field-muted">
            <span dir="ltr">{entry.booking_ref}</span>
            {entry.seat_no !== null ? ` · ${t('field.call.seat', { n: entry.seat_no })}` : ''}
            {entry.group_name ? ` · ${(lang === 'ar' ? entry.group_name_ar : null) ?? entry.group_name}` : ''}
          </span>
        </span>
        <Badge tone={tone}>{t(`field.call.${status}`)}</Badge>
      </button>
      <span className="field-roll__side">
        {waiting ? <span className="field-dot" title={t('field.queue.title')} aria-label={t('field.queue.title')} /> : null}
        {entry.phone ? (
          <IconButton icon="phone" label={t('field.call.call', { name })} to={telHref(entry.phone)} />
        ) : entry.file_phone ? (
          <IconButton icon="phone" label={t('field.call.call_file', { name: entry.file_contact ?? entry.booking_ref })} to={telHref(entry.file_phone)} />
        ) : null}
        {canMark && status !== 'here' ? (
          <IconButton
            icon={status === 'absent' ? 'undo' : 'user-off'}
            label={status === 'absent' ? t('field.call.unmark') : t('field.call.mark_absent')}
            onClick={() => onMark(status === 'absent' ? 'waiting' : 'absent')}
          />
        ) : null}
      </span>
    </li>
  );
}
