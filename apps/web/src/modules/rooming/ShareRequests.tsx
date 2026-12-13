// The travellers' wishes of a departure: two people who want to share a room, or not to. They hold for every stay;
// the board shows a broken "together" wish as a warning and an "apart" one as a refusal. Server: /departures/:id/share-requests.
import { useMemo, useState, type FormEvent } from 'react';
import { ApiError, Button, Card, EmptyState, Field, FormGrid, IconButton, Input, QueryState, Segmented, Select, StatusPill, Table, useConfirm, useToast, type Column } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { useAddShareRequest, useBoard, useDeleteShareRequest, useShareRequests, type ShareRequest, type Traveller } from './data';
import { personName, roomingErrorText } from './words';

export function ShareRequests({ departureId, planId, closed }: { departureId: string; planId: string | null; closed: boolean }) {
  const { t, has } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const requests = useShareRequests(departureId);
  const remove = useDeleteShareRequest(departureId);
  const mayWrite = can('rooming.write') && !closed;

  const columns: Column<ShareRequest>[] = [
    {
      key: 'kind',
      header: t('rooming.wish.kind'),
      render: (request) => (
        <StatusPill tone={request.kind === 'together' ? 'info' : 'warn'} icon={request.kind === 'together' ? 'users' : 'block'}>
          {t(`rooming.wish.${request.kind}`)}
        </StatusPill>
      ),
    },
    {
      key: 'a',
      header: t('rooming.wish.first'),
      primary: true,
      render: (request) => (
        <>
          {request.traveller_a_name} <span className="bv-muted" dir="ltr">{request.booking_a_ref}</span>
        </>
      ),
    },
    {
      key: 'b',
      header: t('rooming.wish.second'),
      render: (request) => (
        <>
          {request.traveller_b_name} <span className="bv-muted" dir="ltr">{request.booking_b_ref}</span>
        </>
      ),
    },
    { key: 'note', header: t('common.notes'), render: (request) => request.note ?? '—', hideOnNarrow: true },
    { key: 'created_by_name', header: t('common.created_by'), render: (request) => request.created_by_name ?? '—', hideOnNarrow: true },
    ...(mayWrite
      ? [
          {
            key: 'remove',
            header: t('common.actions'),
            hideLabelOnNarrow: true,
            render: (request: ShareRequest) => (
              <IconButton
                icon="delete"
                variant="danger"
                size="sm"
                label={t('rooming.wish.remove', { a: request.traveller_a_name, b: request.traveller_b_name })}
                onClick={async () => {
                  const ok = await confirm({ title: t('rooming.wish.remove', { a: request.traveller_a_name, b: request.traveller_b_name }), confirmLabel: t('common.delete'), tone: 'danger' });
                  if (ok) remove.mutate(request.id, { onSuccess: () => toast.success(t('common.deleted')), onError: (error) => toast.error(roomingErrorText(error, t, has)) });
                }}
              />
            ),
          },
        ]
      : []),
  ];

  return (
    <Card title={t('rooming.wish.title')} subtitle={t('rooming.wish.subtitle')}>
      <div className="bv-stack">
        <QueryState query={requests} isEmpty={(list) => list.total === 0} empty={<EmptyState compact icon="users" title={t('rooming.wish.none')} />}>
          {(list) => <Table caption={t('rooming.wish.title')} columns={columns} rows={list.items} rowKey={(request) => request.id} dense />}
        </QueryState>
        {mayWrite ? planId ? <WishForm departureId={departureId} planId={planId} /> : <p className="bv-muted">{t('rooming.wish.needs_plan')}</p> : null}
      </div>
    </Card>
  );
}

function WishForm({ departureId, planId }: { departureId: string; planId: string }) {
  const { t, lang, has } = useI18n();
  const toast = useToast();
  const board = useBoard(planId);
  const add = useAddShareRequest(departureId);
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [kind, setKind] = useState<'together' | 'apart'>('together');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const travellers = useMemo(() => {
    const all: Traveller[] = [];
    for (const room of board.data?.rooms ?? []) all.push(...room.occupants.filter((o) => !o.gone));
    for (const group of board.data?.unplaced ?? []) all.push(...group.travellers);
    return all.sort((a, b) => personName(a, lang).localeCompare(personName(b, lang)));
  }, [board.data, lang]);
  const options = travellers.map((traveller) => ({ value: traveller.traveller_id, label: `${personName(traveller, lang)} · ${traveller.booking_ref}` }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!first) found.traveller_a = t('common.field.required');
    if (!second) found.traveller_b = t('common.field.required');
    if (first && first === second) found.traveller_b = t('rooming.wish.same');
    if (note.trim().length > 2000) found.note = t('rooming.wish.note_long');
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    add.mutate(
      { traveller_a: first, traveller_b: second, kind, note: note.trim() || null },
      {
        onSuccess: () => {
          toast.success(t('rooming.wish.added'));
          setFirst('');
          setSecond('');
          setNote('');
        },
        onError: (error) => {
          const fields = error instanceof ApiError ? error.fieldErrors : {};
          if (Object.keys(fields).length > 0) setErrors(fields);
          else toast.error(roomingErrorText(error, t, has));
        },
      },
    );
  };

  if (travellers.length < 2) return null;
  return (
    <form className="bv-stack bv-stack--sm" onSubmit={submit} noValidate aria-label={t('rooming.wish.add')}>
      <h3 className="rooming-section-title">{t('rooming.wish.add')}</h3>
      <FormGrid columns={2}>
        <Field label={t('rooming.wish.first')} error={errors.traveller_a} required>
          <Select<string> value={first} onChange={setFirst} placeholder={t('common.select')} options={options} />
        </Field>
        <Field label={t('rooming.wish.second')} error={errors.traveller_b} required>
          <Select<string> value={second} onChange={setSecond} placeholder={t('common.select')} options={options} />
        </Field>
        <Field label={t('rooming.wish.kind')} group>
          <Segmented<'together' | 'apart'>
            value={kind}
            onChange={setKind}
            options={[
              { value: 'together', label: t('rooming.wish.together'), icon: 'users' },
              { value: 'apart', label: t('rooming.wish.apart'), icon: 'block' },
            ]}
          />
        </Field>
        <Field label={t('common.notes')} error={errors.note}>
          <Input value={note} onValueChange={setNote} maxLength={2000} />
        </Field>
      </FormGrid>
      <div className="bv-row bv-row--end">
        <Button type="submit" icon="add" loading={add.isPending}>
          {t('rooming.wish.add_submit')}
        </Button>
      </div>
    </form>
  );
}
