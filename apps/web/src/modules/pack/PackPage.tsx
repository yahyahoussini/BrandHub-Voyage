// /pack/:departureId: preparing the pilgrim's pack of a departure. Groups and their guide, who is in which group,
// the day-by-day programme, what is still missing, then a numbered pack issued from a frozen copy and printed in
// three parts (badges, luggage tags, booklet). Server: GET /departures/:id/pack and its group, day and pack routes.
import { useMemo, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  DateText,
  EmptyState,
  Field,
  FormGrid,
  IconButton,
  Input,
  Modal,
  PageHeader,
  QueryState,
  Select,
  Table,
  Textarea,
  formatDate,
  isApiError,
  useConfirm,
  useToast,
  type Column,
} from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import {
  useAssignGroup,
  useDeleteDay,
  useDeleteGroup,
  useIssuePack,
  usePackOverview,
  useSaveDay,
  useSaveGroup,
  type IssuedPack,
  type PackDay,
  type PackGroup,
  type PackOverview,
  type PackStaff,
  type PackTraveller,
} from './data';
import { PRINT_PARTS, arabicName, contactUrl, latinName, useSay } from './lib';
import { QrCode } from './QrCode';
import './pack.css';

const blankToNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());

export function PackPage() {
  const { departureId = '' } = useParams();
  const { t } = useI18n();
  const say = useSay();
  const overview = usePackOverview(departureId);
  const code = overview.data?.departure.code;
  usePageTitle(code ? t('pack.title_of', { code }) : t('pack.title'));

  return (
    <>
      <PageHeader title={code ? t('pack.title_of', { code }) : t('pack.title')} subtitle={t('pack.intro')} back={{ to: `/departures/${departureId}`, label: t('pack.back') }} />
      <QueryState
        query={overview}
        renderError={(error, retry) =>
          isApiError(error) && error.status === 404 ? (
            <EmptyState icon="search" title={t('pack.print.not_found')} description={say(error)} action={<Button to="/departures">{t('pack.back')}</Button>} />
          ) : (
            <Alert tone="danger" title={t('pack.failed')} actions={<Button onClick={retry}>{t('common.retry')}</Button>}>
              {say(error)}
            </Alert>
          )
        }
      >
        {(data) => <PackContent data={data} />}
      </QueryState>
    </>
  );
}

function PackContent({ data }: { data: PackOverview }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const locked = data.departure.status === 'completed' || data.departure.status === 'cancelled';
  const editable = can('departures.write') && !locked;

  return (
    <div className="bv-stack pack-page">
      {locked ? (
        <Alert tone="info" title={t('pack.locked_title')}>
          {t('pack.locked_text')}
        </Alert>
      ) : null}
      <Readiness data={data} />
      <PacksCard data={data} editable={editable} />
      <GroupsCard data={data} editable={editable} />
      <TravellersCard data={data} editable={editable} />
      <DaysCard data={data} editable={editable} />
      <ContactCard path={data.contact_path} />
    </div>
  );
}

function Readiness({ data }: { data: PackOverview }) {
  const { t } = useI18n();
  if (data.warnings.length === 0) {
    return <Alert tone="ok">{t('pack.warnings.none')}</Alert>;
  }
  return (
    <Alert tone="warn" title={t('pack.warnings.title')}>
      <ul className="pack-warnings">
        {data.warnings.map((warning) => (
          <li key={warning.code}>{t(`pack.warning.${warning.code}`, { count: warning.count ?? 0 })}</li>
        ))}
      </ul>
      <p className="bv-muted">{t('pack.warnings.hint')}</p>
    </Alert>
  );
}

// ── Issued packs ──

function PacksCard({ data, editable }: { data: PackOverview; editable: boolean }) {
  const { t, lang } = useI18n();
  const say = useSay();
  const toast = useToast();
  const confirm = useConfirm();
  const issue = useIssuePack(data.departure.id);

  const onIssue = async () => {
    const yes = await confirm({ title: t('pack.packs.issue_title'), message: t('pack.packs.issue_message'), confirmLabel: t('pack.packs.issue'), confirmIcon: 'print' });
    if (!yes) return;
    issue.mutate(undefined, {
      onSuccess: (pack) => toast.success(t('pack.packs.issued', { number: pack.number })),
      onError: (error) => toast.error(say(error)),
    });
  };

  const columns: Column<IssuedPack>[] = [
    {
      key: 'number',
      header: t('pack.packs.number'),
      primary: true,
      render: (pack, index) => (
        <span className="pack-two-lines">
          <span dir="ltr" className="bv-num">
            {pack.number}
          </span>
          {index === 0 ? <Badge tone="info">{t('pack.packs.latest')}</Badge> : null}
        </span>
      ),
    },
    { key: 'issued_at', header: t('pack.packs.issued_at'), render: (pack) => formatDate(pack.issued_at, lang, 'datetime') },
    { key: 'traveller_count', header: t('pack.packs.count'), numeric: true },
    { key: 'issued_by_name', header: t('pack.packs.issued_by'), hideOnNarrow: true, render: (pack) => pack.issued_by_name ?? '—' },
    {
      key: 'print',
      header: t('pack.packs.print'),
      align: 'end',
      hideLabelOnNarrow: true,
      render: (pack) => (
        <span className="pack-row-actions">
          {PRINT_PARTS.map((part) => (
            <Button key={part} size="sm" icon={part === 'badges' ? 'id-card' : part === 'tags' ? 'luggage' : 'document'} to={`/print/packs/${pack.id}/${part}`} aria-label={t('pack.part.print_one', { part: t(`pack.part.${part}`), number: pack.number })}>
              {t(`pack.part.${part}`)}
            </Button>
          ))}
        </span>
      ),
    },
  ];

  return (
    <Card
      title={t('pack.packs.title')}
      padding="none"
      actions={
        editable ? (
          <Button variant="primary" icon="print" loading={issue.isPending} disabled={data.travellers.length === 0} onClick={() => void onIssue()}>
            {t('pack.packs.issue')}
          </Button>
        ) : undefined
      }
    >
      <Table
        caption={t('pack.packs.title')}
        columns={columns}
        rows={data.packs}
        rowKey={(pack) => pack.id}
        empty={<EmptyState compact icon="print" title={t('pack.packs.empty')} description={editable ? t('pack.packs.empty_hint') : undefined} />}
      />
    </Card>
  );
}

// ── Groups ──

function staffName(member: PackStaff, t: (key: string) => string): string {
  return `${member.name ?? t('pack.groups.unnamed_staff')} · ${t(`pack.role.${member.role}`)}`;
}

function GroupDialog({ data, group, onClose }: { data: PackOverview; group: PackGroup | null; onClose: () => void }) {
  const { t } = useI18n();
  const say = useSay();
  const toast = useToast();
  const save = useSaveGroup(data.departure.id);
  const [name, setName] = useState(group?.name ?? '');
  const [nameAr, setNameAr] = useState(group?.name_ar ?? '');
  const [guide, setGuide] = useState(group?.guide_staff_id ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() === '') {
      setErrors({ name: t('common.field.required') });
      return;
    }
    setErrors({});
    setFailure('');
    save.mutate(
      { id: group?.id, name: name.trim(), name_ar: blankToNull(nameAr), guide_staff_id: guide === '' ? null : guide },
      {
        onSuccess: () => {
          toast.success(t('common.saved'));
          onClose();
        },
        onError: (error) => {
          if (isApiError(error) && Object.keys(error.fieldErrors).length > 0) setErrors(error.fieldErrors);
          setFailure(say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!save.isPending}
      title={group ? t('pack.groups.edit') : t('pack.groups.add')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="pack-group" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="pack-group" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('pack.groups.name')} error={errors.name} required>
            <Input value={name} onValueChange={setName} maxLength={60} />
          </Field>
          <Field label={t('pack.groups.name_ar')} error={errors.name_ar}>
            <Input value={nameAr} onValueChange={setNameAr} maxLength={60} dir="rtl" lang="ar" />
          </Field>
          <Field label={t('pack.groups.guide')} hint={t('pack.groups.guide_hint')} error={errors.guide_staff_id} span="full">
            <Select value={guide} onChange={setGuide} placeholder={t('pack.groups.guide_none')} options={data.staff.map((member) => ({ value: member.id, label: staffName(member, t) }))} />
          </Field>
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}

function GroupsCard({ data, editable }: { data: PackOverview; editable: boolean }) {
  const { t } = useI18n();
  const say = useSay();
  const toast = useToast();
  const confirm = useConfirm();
  const remove = useDeleteGroup(data.departure.id);
  const [dialog, setDialog] = useState<{ group: PackGroup | null } | null>(null);

  const onDelete = async (group: PackGroup) => {
    const yes = await confirm({ title: t('pack.groups.delete_title', { name: group.name }), message: t('pack.groups.delete_message'), tone: 'danger', confirmLabel: t('common.delete'), confirmIcon: 'delete' });
    if (!yes) return;
    remove.mutate(group.id, {
      onSuccess: (result) => toast.success(t('pack.groups.deleted', { count: result.travellers_released })),
      onError: (error) => toast.error(say(error)),
    });
  };

  const columns: Column<PackGroup>[] = [
    {
      key: 'name',
      header: t('pack.groups.name'),
      primary: true,
      render: (group) => (
        <span className="pack-two-lines">
          <span>{group.name}</span>
          {group.name_ar ? (
            <span className="bv-muted" dir="rtl" lang="ar">
              {group.name_ar}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'guide',
      header: t('pack.groups.guide'),
      render: (group) =>
        group.guide_staff_id ? (
          <span className="pack-two-lines">
            <span>{group.guide_name ?? t('pack.groups.unnamed_staff')}</span>
            {group.guide_phone ? (
              <span className="bv-muted" dir="ltr">
                {group.guide_phone}
              </span>
            ) : null}
          </span>
        ) : (
          <span className="bv-muted">{t('pack.groups.no_guide')}</span>
        ),
    },
    { key: 'traveller_count', header: t('pack.groups.travellers'), numeric: true },
    ...(editable
      ? ([
          {
            key: 'actions',
            header: t('common.actions'),
            align: 'end',
            hideLabelOnNarrow: true,
            render: (group) => (
              <span className="pack-row-actions">
                <IconButton icon="edit" variant="ghost" size="sm" label={t('pack.groups.edit_one', { name: group.name })} onClick={() => setDialog({ group })} />
                <IconButton icon="delete" variant="ghost" size="sm" label={t('pack.groups.delete_one', { name: group.name })} onClick={() => void onDelete(group)} />
              </span>
            ),
          },
        ] satisfies Column<PackGroup>[])
      : []),
  ];

  return (
    <Card
      title={t('pack.groups.title')}
      subtitle={t('pack.groups.intro')}
      padding="none"
      actions={
        editable ? (
          <Button icon="add" onClick={() => setDialog({ group: null })}>
            {t('pack.groups.add')}
          </Button>
        ) : undefined
      }
    >
      <Table
        caption={t('pack.groups.title')}
        columns={columns}
        rows={data.groups}
        rowKey={(group) => group.id}
        empty={<EmptyState compact icon="users" title={t('pack.groups.empty')} description={t('pack.groups.empty_hint')} />}
      />
      {dialog ? <GroupDialog data={data} group={dialog.group} onClose={() => setDialog(null)} /> : null}
    </Card>
  );
}

// ── Travellers and their group ──

function TravellersCard({ data, editable }: { data: PackOverview; editable: boolean }) {
  const { t } = useI18n();
  const say = useSay();
  const toast = useToast();
  const assign = useAssignGroup(data.departure.id);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [target, setTarget] = useState('');
  const groupName = useMemo(() => new Map(data.groups.map((group) => [group.id, group.name])), [data.groups]);
  // Travellers who left the departure since the selection drop out of it.
  const chosen = data.travellers.filter((traveller) => selected.has(traveller.id)).map((traveller) => traveller.id);
  const all = data.travellers.length > 0 && chosen.length === data.travellers.length;

  const toggle = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const move = (groupId: string | null) =>
    assign.mutate(
      { group_id: groupId, traveller_ids: chosen },
      {
        onSuccess: (result) => {
          toast.success(t('pack.travellers.moved', { count: result.changed }));
          setSelected(new Set());
        },
        onError: (error) => toast.error(say(error)),
      },
    );

  const columns: Column<PackTraveller>[] = [
    ...(editable && data.groups.length > 0
      ? ([
          {
            key: 'select',
            header: t('pack.travellers.select_all'),
            width: '3rem',
            hideLabelOnNarrow: true,
            render: (traveller) => <Checkbox checked={selected.has(traveller.id)} onChange={(on) => toggle(traveller.id, on)} aria-label={t('pack.travellers.select_one', { name: latinName(traveller) })} />,
          },
        ] satisfies Column<PackTraveller>[])
      : []),
    {
      key: 'name',
      header: t('pack.travellers.name'),
      primary: true,
      render: (traveller) => (
        <span className="pack-two-lines">
          <span dir="ltr">{latinName(traveller)}</span>
          {arabicName(traveller) ? (
            <span className="bv-muted" dir="rtl" lang="ar">
              {arabicName(traveller)}
            </span>
          ) : null}
        </span>
      ),
    },
    { key: 'booking_ref', header: t('pack.travellers.booking'), hideOnNarrow: true, render: (traveller) => <span dir="ltr">{traveller.booking_ref}</span> },
    { key: 'tier_name', header: t('pack.travellers.tier'), hideOnNarrow: true, render: (traveller) => traveller.tier_name ?? '—' },
    {
      key: 'group',
      header: t('pack.travellers.group'),
      render: (traveller) => (traveller.group_id ? groupName.get(traveller.group_id) ?? '—' : <span className="bv-muted">{t('pack.travellers.no_group')}</span>),
    },
    {
      key: 'photo',
      header: t('pack.travellers.photo'),
      render: (traveller) => (traveller.has_photo ? <Badge tone="ok">{t('pack.travellers.photo_yes')}</Badge> : <Badge tone="warn">{t('pack.travellers.photo_no')}</Badge>),
    },
  ];

  return (
    <Card title={t('pack.travellers.title')} padding="none">
      {editable && data.groups.length > 0 && data.travellers.length > 0 ? (
        <div className="pack-assign">
          <Checkbox checked={all} indeterminate={!all && chosen.length > 0} onChange={(on) => setSelected(on ? new Set(data.travellers.map((traveller) => traveller.id)) : new Set())} label={t('pack.travellers.select_all')} />
          <span className="bv-muted">{t('pack.travellers.selected', { count: chosen.length })}</span>
          <span className="pack-assign__move">
            <Select size="sm" value={target} onChange={setTarget} placeholder={t('pack.travellers.choose_group')} aria-label={t('pack.travellers.move_to')} options={data.groups.map((group) => ({ value: group.id, label: group.name }))} />
            <Button size="sm" icon="users" disabled={chosen.length === 0 || target === ''} loading={assign.isPending && assign.variables?.group_id !== null} onClick={() => move(target)}>
              {t('pack.travellers.move')}
            </Button>
            <Button size="sm" variant="ghost" icon="user-off" disabled={chosen.length === 0} loading={assign.isPending && assign.variables?.group_id === null} onClick={() => move(null)}>
              {t('pack.travellers.release')}
            </Button>
          </span>
        </div>
      ) : null}
      <Table caption={t('pack.travellers.title')} columns={columns} rows={data.travellers} rowKey={(traveller) => traveller.id} empty={<EmptyState compact icon="users" title={t('pack.travellers.empty')} />} />
    </Card>
  );
}

// ── Day-by-day programme ──

function DayDialog({ data, day, onClose }: { data: PackOverview; day: PackDay | null; onClose: () => void }) {
  const { t } = useI18n();
  const say = useSay();
  const toast = useToast();
  const save = useSaveDay(data.departure.id);
  const lastDay = Number(data.departure.nights) + 1;
  const nextFree = useMemo(() => {
    const taken = new Set(data.days.map((d) => d.day_no));
    for (let n = 1; n <= lastDay; n++) if (!taken.has(n)) return n;
    return lastDay;
  }, [data.days, lastDay]);
  const [dayNo, setDayNo] = useState(String(day?.day_no ?? nextFree));
  const [city, setCity] = useState(day?.city ?? '');
  const [title, setTitle] = useState(day?.title ?? '');
  const [titleAr, setTitleAr] = useState(day?.title_ar ?? '');
  const [body, setBody] = useState(day?.body ?? '');
  const [bodyAr, setBodyAr] = useState(day?.body_ar ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    const number = Number(dayNo);
    if (!Number.isInteger(number) || number < 1) found.day_no = t('common.field.required');
    else if (number > lastDay) found.day_no = t('pack.days.last_day', { day: lastDay });
    if (title.trim() === '') found.title = t('common.field.required');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setFailure('');
    save.mutate(
      { id: day?.id, day_no: number, city: blankToNull(city), title: title.trim(), title_ar: blankToNull(titleAr), body: blankToNull(body), body_ar: blankToNull(bodyAr) },
      {
        onSuccess: () => {
          toast.success(t('common.saved'));
          onClose();
        },
        onError: (error) => {
          if (isApiError(error) && Object.keys(error.fieldErrors).length > 0) setErrors(error.fieldErrors);
          setFailure(say(error));
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!save.isPending}
      size="lg"
      title={day ? t('pack.days.edit') : t('pack.days.add')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="pack-day" icon="save" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form id="pack-day" className="bv-stack" onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('pack.days.day_no')} hint={t('pack.days.last_day', { day: lastDay })} error={errors.day_no} required>
            <Input value={dayNo} onValueChange={setDayNo} type="number" inputMode="numeric" min={1} max={lastDay} dir="ltr" />
          </Field>
          <Field label={t('pack.days.city')} error={errors.city}>
            <Input value={city} onValueChange={setCity} maxLength={100} />
          </Field>
          <Field label={t('pack.days.title_fr')} error={errors.title} required>
            <Input value={title} onValueChange={setTitle} maxLength={200} />
          </Field>
          <Field label={t('pack.days.title_ar')} error={errors.title_ar}>
            <Input value={titleAr} onValueChange={setTitleAr} maxLength={200} dir="rtl" lang="ar" />
          </Field>
          <Field label={t('pack.days.body')} error={errors.body}>
            <Textarea value={body} onValueChange={setBody} maxLength={4000} rows={4} />
          </Field>
          <Field label={t('pack.days.body_ar')} error={errors.body_ar}>
            <Textarea value={bodyAr} onValueChange={setBodyAr} maxLength={4000} rows={4} dir="rtl" lang="ar" />
          </Field>
        </FormGrid>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}

function DaysCard({ data, editable }: { data: PackOverview; editable: boolean }) {
  const { t, lang } = useI18n();
  const say = useSay();
  const toast = useToast();
  const confirm = useConfirm();
  const remove = useDeleteDay(data.departure.id);
  const [dialog, setDialog] = useState<{ day: PackDay | null } | null>(null);

  const onDelete = async (day: PackDay) => {
    const yes = await confirm({ title: t('pack.days.delete_title', { day: day.day_no }), message: t('pack.days.delete_message'), tone: 'danger', confirmLabel: t('common.delete'), confirmIcon: 'delete' });
    if (!yes) return;
    remove.mutate(day.id, { onSuccess: () => toast.success(t('common.deleted')), onError: (error) => toast.error(say(error)) });
  };

  const columns: Column<PackDay>[] = [
    { key: 'day_no', header: t('pack.days.day_no'), numeric: true, width: '4rem' },
    { key: 'date', header: t('pack.days.date'), render: (day) => <DateText value={day.date} format="long" /> },
    { key: 'city', header: t('pack.days.city'), hideOnNarrow: true, render: (day) => day.city ?? '—' },
    {
      key: 'title',
      header: t('pack.days.title_fr'),
      primary: true,
      render: (day) => (
        <span className="pack-two-lines">
          <span>{day.title}</span>
          {day.title_ar ? (
            <span className="bv-muted" dir="rtl" lang="ar">
              {day.title_ar}
            </span>
          ) : null}
        </span>
      ),
    },
    ...(editable
      ? ([
          {
            key: 'actions',
            header: t('common.actions'),
            align: 'end',
            hideLabelOnNarrow: true,
            render: (day) => (
              <span className="pack-row-actions">
                <IconButton icon="edit" variant="ghost" size="sm" label={t('pack.days.edit_one', { day: day.day_no })} onClick={() => setDialog({ day })} />
                <IconButton icon="delete" variant="ghost" size="sm" label={t('pack.days.delete_one', { day: day.day_no })} onClick={() => void onDelete(day)} />
              </span>
            ),
          },
        ] satisfies Column<PackDay>[])
      : []),
  ];

  return (
    <Card
      title={t('pack.days.title')}
      subtitle={`${t('pack.days.intro')} ${formatDate(data.departure.departs_on, lang, 'long')} → ${formatDate(data.departure.returns_on, lang, 'long')}`}
      padding="none"
      actions={
        editable ? (
          <Button icon="calendar-add" onClick={() => setDialog({ day: null })}>
            {t('pack.days.add')}
          </Button>
        ) : undefined
      }
    >
      <Table
        caption={t('pack.days.title')}
        columns={columns}
        rows={data.days}
        rowKey={(day) => day.id}
        empty={<EmptyState compact icon="calendar-days" title={t('pack.days.empty')} description={editable ? t('pack.days.empty_hint') : undefined} />}
      />
      {dialog ? <DayDialog data={data} day={dialog.day} onClose={() => setDialog(null)} /> : null}
    </Card>
  );
}

// ── The page the QR code opens ──

function ContactCard({ path }: { path: string | null }) {
  const { t } = useI18n();
  const url = path ? contactUrl(path) : null;
  return (
    <Card title={t('pack.contact.title')} subtitle={t('pack.contact.intro')}>
      {url && path ? (
        <div className="pack-contact">
          <QrCode value={url} label={t('pack.contact.qr_label')} size={128} />
          <div className="bv-stack">
            <p className="pack-contact__url" dir="ltr">
              {url}
            </p>
            <span>
              <Button icon="external" to={path}>
                {t('pack.contact.open')}
              </Button>
            </span>
          </div>
        </div>
      ) : (
        <p className="bv-muted">{t('pack.contact.none')}</p>
      )}
    </Card>
  );
}
