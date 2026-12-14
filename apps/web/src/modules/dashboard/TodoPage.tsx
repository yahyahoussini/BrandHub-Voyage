// /todo — the to-do items: mine or everything I may see, by status, priority, kind and "put aside", with a search;
// each item can be closed, put aside, taken, handed to a colleague, handed back, dismissed or reopened. A task can be
// written by hand, for oneself, a colleague or nobody.
// Server: GET/POST /work-items, POST /work-items/:id/{done,dismiss,reopen,assign,snooze}; GET /users/directory.
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ApiError,
  AppLink,
  Button,
  Card,
  DateInput,
  DateText,
  EmptyState,
  Field,
  FormGrid,
  Input,
  Modal,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Segmented,
  Select,
  StatusPill,
  Table,
  Textarea,
  todayIso,
  useToast,
  type Column,
} from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { usePageTitle } from '../../core/title';
import { useAuth } from '../../core/auth';
import { PRIORITIES, useColleagues, useCreateTask, useWorkItems, type Priority, type WorkItem, type WorkItemFilters, type WorkItemStatus } from './data';
import { KINDS, PRIORITY_TONE, entityPath, instantOn } from './lib';
import { WorkItemActions } from './WorkItemActions';
import './dashboard.css';

const PAGE_SIZE = 25;
const STATUSES: Array<WorkItemStatus | 'all'> = ['open', 'done', 'dismissed', 'all'];

function oneOf<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function TodoPage() {
  const { t, has } = useI18n();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  usePageTitle(t('dashboard.todo.page'));

  // The filters live in the address, so a filtered list can be shared and comes back with "back".
  const filters: WorkItemFilters = {
    scope: oneOf(params.get('scope'), ['mine', 'all'] as const, 'mine'),
    status: oneOf(params.get('status'), STATUSES, 'open'),
    priority: oneOf<Priority | ''>(params.get('priority'), PRIORITIES, ''),
    kind: oneOf<string>(params.get('kind'), KINDS, ''),
    snoozed: oneOf(params.get('snoozed'), ['true', 'false'] as const, '' as 'true' | 'false' | ''),
    q: params.get('q') ?? '',
    limit: PAGE_SIZE,
    offset: Math.max(0, Number(params.get('offset')) || 0),
  };
  const items = useWorkItems(filters);
  const set = (name: string, value: string) =>
    setParams(
      (before) => {
        const next = new URLSearchParams(before);
        if (value === '') next.delete(name);
        else next.set(name, value);
        if (name !== 'offset') next.delete('offset');
        return next;
      },
      { replace: true },
    );
  const filtered = filters.priority !== '' || filters.kind !== '' || filters.snoozed !== '' || filters.q !== '' || filters.status !== 'open';

  const columns: Column<WorkItem>[] = [
    { key: 'priority', header: t('dashboard.col.priority'), render: (item) => <StatusPill tone={PRIORITY_TONE[item.priority]}>{t(`dashboard.priority.${item.priority}`)}</StatusPill> },
    {
      key: 'title',
      header: t('dashboard.col.item'),
      primary: true,
      render: (item) => {
        const to = entityPath(item.entity_type, item.entity_id, item.kind);
        return (
          <div className="dashboard-todo__body">
            <p className="dashboard-todo__title">{to ? <AppLink to={to}>{item.title}</AppLink> : item.title}</p>
            <p className="dashboard-todo__meta">
              <span>{has(`dashboard.kind.${item.kind}`) ? t(`dashboard.kind.${item.kind}`) : item.kind}</span>
              {item.detail ? <span>{item.detail}</span> : null}
            </p>
          </div>
        );
      },
    },
    { key: 'due_at', header: t('dashboard.col.due'), render: (item) => (item.due_at ? <DateText value={item.due_at} format="datetime" /> : '—') },
    { key: 'assigned_to_name', header: t('dashboard.col.assignee'), render: (item) => item.assigned_to_name ?? t('dashboard.nobody'), hideOnNarrow: true },
    {
      key: 'status',
      header: t('common.status'),
      render: (item) =>
        item.status === 'open' ? (
          item.is_snoozed ? (
            <StatusPill tone="neutral" icon="clock">
              {t('dashboard.status.snoozed_until')} <DateText value={item.snoozed_until} format="datetime" />
            </StatusPill>
          ) : (
            <StatusPill tone="warn" icon="pending">
              {t('dashboard.status.open')}
            </StatusPill>
          )
        ) : (
          <StatusPill tone={item.status === 'done' ? 'ok' : 'neutral'} icon={item.status === 'done' ? 'check' : 'close'}>
            {t(`dashboard.status.${item.status}`)} {item.done_by_name ? `· ${item.done_by_name}` : ''}
          </StatusPill>
        ),
    },
    { key: 'actions', header: t('common.actions'), hideLabelOnNarrow: true, render: (item) => <WorkItemActions item={item} /> },
  ];

  return (
    <>
      <PageHeader
        title={t('dashboard.todo.page')}
        subtitle={items.data ? t('dashboard.todo.count', { count: items.data.total }) : t('dashboard.todo.subtitle')}
        actions={
          <Button variant="primary" icon="add" onClick={() => setCreating(true)}>
            {t('dashboard.task.new')}
          </Button>
        }
      >
        <div className="bv-stack bv-stack--sm">
          <Segmented<'mine' | 'all'>
            aria-label={t('dashboard.filter.scope')}
            value={filters.scope}
            onChange={(value) => set('scope', value === 'mine' ? '' : value)}
            options={[
              { value: 'mine', label: t('dashboard.filter.mine'), icon: 'user' },
              { value: 'all', label: t('dashboard.filter.all'), icon: 'users' },
            ]}
          />
          <div className="dashboard-filters">
            <SearchInput value={filters.q} onChange={(value) => set('q', value)} placeholder={t('dashboard.filter.search')} aria-label={t('dashboard.filter.search')} />
            <Select<WorkItemStatus | 'all'>
              aria-label={t('common.status')}
              value={filters.status}
              onChange={(value) => set('status', value === 'open' || value === '' ? '' : value)}
              options={STATUSES.map((value) => ({ value, label: t(`dashboard.filter.status.${value}`) }))}
            />
            <Select<Priority>
              aria-label={t('dashboard.col.priority')}
              value={filters.priority}
              onChange={(value) => set('priority', value)}
              placeholder={t('dashboard.filter.all_priorities')}
              options={PRIORITIES.map((value) => ({ value, label: t(`dashboard.priority.${value}`) }))}
            />
            <Select<string>
              aria-label={t('dashboard.filter.kind')}
              value={filters.kind}
              onChange={(value) => set('kind', value)}
              placeholder={t('dashboard.filter.all_kinds')}
              options={KINDS.map((value) => ({ value, label: t(`dashboard.kind.${value}`) }))}
            />
            <Select<'true' | 'false'>
              aria-label={t('dashboard.filter.snoozed')}
              value={filters.snoozed}
              onChange={(value) => set('snoozed', value)}
              placeholder={t('dashboard.filter.snoozed_any')}
              options={[
                { value: 'false', label: t('dashboard.filter.snoozed_no') },
                { value: 'true', label: t('dashboard.filter.snoozed_yes') },
              ]}
            />
          </div>
        </div>
      </PageHeader>

      <QueryState
        query={items}
        isEmpty={(list) => list.total === 0 && !filtered}
        empty={<EmptyState icon="done" title={t(filters.scope === 'mine' ? 'dashboard.todo.empty_mine' : 'dashboard.todo.empty')} description={t('dashboard.todo.empty_hint')} />}
      >
        {(list) => (
          <Card padding="none" footer={<Pagination total={list.total} limit={PAGE_SIZE} offset={filters.offset} onChange={(offset) => set('offset', offset === 0 ? '' : String(offset))} />}>
            <Table caption={t('dashboard.todo.page')} columns={columns} rows={list.items} rowKey={(item) => item.id} loading={items.isFetching} empty={t('dashboard.todo.no_match')} />
          </Card>
        )}
      </QueryState>

      <NewTaskDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

function NewTaskDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <NewTaskForm onClose={onClose} /> : null;
}

function NewTaskForm({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const create = useCreateTask();
  const colleagues = useColleagues();
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [due, setDue] = useState('');
  const [priority, setPriority] = useState<Priority>('normal');
  // Mine unless said otherwise; '' = nobody.
  const [assignee, setAssignee] = useState(user?.id ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});

  // The author first, then the colleagues by name. The author is offered even while the names load, or if they fail.
  const others = (colleagues.data ?? []).filter((colleague) => colleague.id !== user?.id).map((colleague) => ({ value: colleague.id, label: colleague.full_name }));
  const people = [...(user ? [{ value: user.id, label: t('dashboard.hand.me', { name: user.full_name }) }] : []), ...others];

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const found: Record<string, string> = {};
    if (title.trim().length < 1) found.title = t('common.field.required');
    else if (title.trim().length > 500) found.title = t('dashboard.task.title_long');
    if (detail.trim().length > 2000) found.detail = t('dashboard.reason_long');
    if (due !== '' && due < todayIso()) found.due_at = t('dashboard.task.due_past');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    create.mutate(
      { title: title.trim(), detail: detail.trim() || null, due_at: due ? instantOn(due, 18) : null, priority, assigned_to: assignee || null },
      {
        onSuccess: () => {
          toast.success(t('dashboard.task.created'));
          onClose();
        },
        onError: (error) => {
          const fields = error instanceof ApiError ? error.fieldErrors : {};
          if (Object.keys(fields).length > 0) setErrors(fields);
          else toast.error(error);
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('dashboard.task.new')}
      dismissable={!create.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={create.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="add" loading={create.isPending} onClick={() => submit()}>
            {t('dashboard.task.create')}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} noValidate>
        <FormGrid columns={2}>
          <Field label={t('dashboard.task.title')} error={errors.title} required span="full">
            <Input value={title} onValueChange={setTitle} maxLength={500} autoFocus />
          </Field>
          <Field label={t('common.details')} error={errors.detail} span="full">
            <Textarea value={detail} onValueChange={setDetail} maxLength={2000} rows={3} />
          </Field>
          <Field label={t('dashboard.task.due')} hint={t('dashboard.task.due_hint')} error={errors.due_at}>
            <DateInput value={due} onChange={setDue} min={todayIso()} />
          </Field>
          <Field label={t('dashboard.col.priority')} error={errors.priority}>
            <Select<Priority> value={priority} onChange={(value) => value !== '' && setPriority(value)} options={PRIORITIES.map((value) => ({ value, label: t(`dashboard.priority.${value}`) }))} />
          </Field>
          <Field label={t('dashboard.col.assignee')} hint={colleagues.isError ? t('dashboard.hand.failed') : t('dashboard.task.assignee_hint')} error={errors.assigned_to} span="full">
            <Select value={assignee} onChange={setAssignee} placeholder={t('dashboard.task.nobody')} options={people} />
          </Field>
        </FormGrid>
      </form>
    </Modal>
  );
}
