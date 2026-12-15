// /offline/devices — the devices that may work offline: one per sign-in, each with its provisional receipt series.
// Everyone sees their own; whoever manages the agency's users sees and revokes every device of the agency.
import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, PageHeader, Segmented, Table, formatDate, useConfirm, useToast, type Column } from '@voyage/ui';
import { api } from '../../core/api';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { useOffline } from '../../core/offline';
import { usePageTitle } from '../../core/title';
import './offline.css';

export interface OfflineDevice {
  id: string;
  user_id: string;
  user_name: string;
  code: string;
  label: string;
  created_at: string;
  last_seen_at: string | null;
  last_offline_at: string | null;
  revoked_at: string | null;
  revoked_by_name: string | null;
  revoke_reason: string | null;
  offline_receipts: number;
}

export function DevicesPage() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const confirm = useConfirm();
  const toast = useToast();
  const queryClient = useQueryClient();
  const current = useOffline().device;
  const mayManage = can('users.manage');
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  usePageTitle(t('offline.devices.title'));

  const devices = useQuery({
    queryKey: ['offline', 'devices', scope],
    queryFn: ({ signal }) => api.get<{ items: OfflineDevice[]; total: number }>('/offline/devices', { query: { all: scope === 'all' ? true : undefined }, signal }),
    placeholderData: keepPreviousData,
  });

  const revoke = useMutation({
    mutationFn: (device: OfflineDevice) => api.post(`/offline/devices/${device.id}/revoke`, {}),
    onSuccess: (_answer, device) => {
      toast.success(t('offline.devices.revoked_toast', { code: device.code }));
      void queryClient.invalidateQueries({ queryKey: ['offline', 'devices'] });
    },
    onError: (error) => toast.error(error),
  });

  const ask = async (device: OfflineDevice) => {
    const ok = await confirm({
      title: t('offline.devices.revoke_title', { code: device.code }),
      message: t('offline.devices.revoke_text'),
      confirmLabel: t('offline.devices.revoke'),
      tone: 'danger',
    });
    if (ok) revoke.mutate(device);
  };

  const when = (value: string | null) => (value ? formatDate(value, lang, 'datetime') : '—');

  const columns: Array<Column<OfflineDevice>> = [
    {
      key: 'code',
      header: t('offline.devices.col.code'),
      render: (row) => (
        <>
          <span dir="ltr">{row.code}</span>
          {row.id === current?.id ? (
            <>
              {' '}
              <Badge tone="info">{t('offline.devices.this_one')}</Badge>
            </>
          ) : null}
        </>
      ),
    },
    { key: 'label', header: t('offline.devices.col.label'), render: (row) => row.label },
    ...(scope === 'all' ? [{ key: 'user', header: t('offline.devices.col.user'), render: (row: OfflineDevice) => row.user_name }] : []),
    { key: 'created', header: t('offline.devices.col.created'), render: (row) => when(row.created_at) },
    { key: 'seen', header: t('offline.devices.col.seen'), render: (row) => when(row.last_seen_at) },
    { key: 'offline', header: t('offline.devices.col.offline'), render: (row) => when(row.last_offline_at) },
    { key: 'receipts', header: t('offline.devices.col.receipts'), numeric: true, render: (row) => row.offline_receipts },
    {
      key: 'state',
      header: t('offline.devices.col.state'),
      render: (row) =>
        row.revoked_at ? (
          <span title={row.revoke_reason ?? undefined}>
            <Badge tone="neutral">{t('offline.devices.revoked', { date: formatDate(row.revoked_at, lang) })}</Badge>
          </span>
        ) : (
          <Badge tone="ok">{t('offline.devices.active')}</Badge>
        ),
    },
    {
      key: 'actions',
      header: '',
      align: 'end',
      render: (row) =>
        row.revoked_at ? null : (
          <Button size="sm" variant="danger" icon="delete" disabled={revoke.isPending} onClick={() => void ask(row)}>
            {t('offline.devices.revoke')}
          </Button>
        ),
    },
  ];

  return (
    <>
      <PageHeader title={t('offline.devices.title')} subtitle={t('offline.devices.subtitle')} back={{ to: '/offline', label: t('offline.devices.back') }} />
      {mayManage ? (
        <Segmented<'mine' | 'all'>
          aria-label={t('offline.devices.title')}
          className="offline-scope"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'mine', label: t('offline.devices.mine') },
            { value: 'all', label: t('offline.devices.all') },
          ]}
        />
      ) : null}
      <Card padding="none">
        {devices.isError ? (
          <Alert tone="danger" title={t('offline.devices.load_failed')} />
        ) : (
          <Table columns={columns} rows={devices.data?.items} rowKey={(row) => row.id} loading={devices.isFetching} empty={t('offline.devices.empty')} caption={t('offline.devices.title')} />
        )}
      </Card>
    </>
  );
}
