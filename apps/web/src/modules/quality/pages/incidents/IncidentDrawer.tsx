// One incident: what happened, who it concerns, who handles it, and the moves its status allows.
import { useState } from 'react';
import { Alert, AppLink, Button, ConfirmDialog, DateText, DescriptionList, Drawer, Field, Money, QueryState, Textarea, enumKey, useToast } from '@voyage/ui';
import { useAuth } from '../../../../core/auth';
import { useI18n } from '../../../../core/i18n';
import { useTripTitle } from '../../../../core/tripTitle';
import { NEXT_STATUSES, useIncident, useMoveIncident, type Incident, type IncidentStatus } from '../../data/incidents';
import { useSay } from '../../lib';
import { IncidentMoment } from '../../parts/moment';
import { IncidentStatusPill, SeverityPill } from '../../parts/pills';

/** The words of each move, by where it goes from where it is. */
function moveLabel(from: IncidentStatus, to: IncidentStatus): string {
  if (to === 'in_progress') return from === 'open' ? 'quality.incidents.take' : 'quality.incidents.resume';
  if (to === 'resolved') return 'quality.incidents.resolve';
  if (to === 'closed') return 'quality.incidents.close';
  return 'quality.incidents.reopen';
}

export function IncidentDrawer({ id, onClose, onEdit }: { id: string | null; onClose: () => void; onEdit: (incident: Incident) => void }) {
  const { t } = useI18n();
  const tripTitle = useTripTitle();
  const { can } = useAuth();
  const incident = useIncident(id);
  const mayWrite = can('quality.write');

  return (
    <Drawer open={id !== null} onClose={onClose} title={incident.data ? `${incident.data.ref} · ${incident.data.title}` : t('quality.incidents.detail')} size="lg">
      {id !== null ? (
        <QueryState query={incident}>
          {(loaded) => (
            <div className="bv-stack bv-stack--lg">
              {loaded.status === 'resolved' || loaded.status === 'closed' ? (
                <Alert tone="ok" title={t('quality.incidents.resolution')}>
                  <p className="quality-text">{loaded.resolution}</p>
                  {loaded.resolved_at ? (
                    <p className="quality-note">
                      {t('quality.incidents.resolved_at')} <DateText value={loaded.resolved_at} format="datetime" />
                    </p>
                  ) : null}
                </Alert>
              ) : null}
              <DescriptionList
                columns={2}
                items={[
                  { label: t('common.status'), value: <IncidentStatusPill status={loaded.status} /> },
                  { label: t('quality.incidents.severity'), value: <SeverityPill severity={loaded.severity} /> },
                  { label: t('quality.incidents.category'), value: t(enumKey('incident_category', loaded.category)) },
                  { label: t('quality.incidents.occurred_at'), value: <IncidentMoment day={loaded.occurred_on} time={loaded.occurred_time} /> },
                  { label: t('quality.incidents.assigned_to'), value: loaded.assigned_to_name ?? t('quality.incidents.nobody') },
                  { label: t('quality.incidents.reported_by'), value: loaded.reported_by_name },
                  { label: t('common.description'), value: loaded.description ? <p className="quality-text">{loaded.description}</p> : null, wide: true, hidden: !loaded.description },
                  {
                    label: t('quality.departure'),
                    value: loaded.departure_id ? (
                      <AppLink to={`/departures/${loaded.departure_id}`}>
                        <span dir="ltr">{loaded.departure_code}</span>
                        {loaded.departure_title ? ` · ${tripTitle(loaded)}` : ''}
                      </AppLink>
                    ) : null,
                    hidden: !loaded.departure_id,
                  },
                  {
                    label: t('quality.booking'),
                    value: loaded.booking_id ? (
                      <AppLink to={`/bookings/${loaded.booking_id}`} dir="ltr">
                        {loaded.booking_ref}
                      </AppLink>
                    ) : null,
                    hidden: !loaded.booking_id,
                  },
                  { label: t('quality.traveller'), value: loaded.traveller_name, hidden: !loaded.booking_traveller_id },
                  { label: t('quality.supplier'), value: loaded.supplier_name, hidden: !loaded.supplier_id },
                  { label: t('quality.incidents.cost'), value: loaded.cost_minor !== null ? <Money minor={loaded.cost_minor} /> : null, hidden: loaded.cost_minor === null },
                  { label: t('common.created_at'), value: <DateText value={loaded.created_at} format="datetime" /> },
                ]}
              />
              {mayWrite && loaded.status !== 'closed' ? <IncidentActions incident={loaded} onEdit={() => onEdit(loaded)} /> : null}
            </div>
          )}
        </QueryState>
      ) : null}
    </Drawer>
  );
}

function IncidentActions({ incident, onEdit }: { incident: Incident; onEdit: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const say = useSay();
  const move = useMoveIncident();
  const [asked, setAsked] = useState<IncidentStatus | null>(null);
  const [resolution, setResolution] = useState('');
  const [resolutionError, setResolutionError] = useState('');
  const [failure, setFailure] = useState('');

  const moves = NEXT_STATUSES[incident.status];
  // The step forward is the screen's main action; going back is secondary.
  const forward: IncidentStatus | undefined = moves[0];

  const run = (to: IncidentStatus, text?: string) => {
    setFailure('');
    move.mutate(
      { id: incident.id, to, resolution: text },
      {
        onSuccess: () => {
          toast.success(t(`quality.incidents.moved_${to}`));
          setAsked(null);
          setResolution('');
        },
        onError: (error) => setFailure(say(error)),
      },
    );
  };

  const confirmResolution = () => {
    if (resolution.trim().length < 3) {
      setResolutionError(t('quality.incidents.resolution_required'));
      return;
    }
    run('resolved', resolution.trim());
  };

  return (
    <>
      {failure && asked === null ? <Alert tone="danger">{failure}</Alert> : null}
      <div className="bv-row bv-row--end">
        <Button icon="edit" onClick={onEdit}>
          {t('common.edit')}
        </Button>
        {moves.map((to) => (
          <Button
            key={to}
            variant={to === forward ? 'primary' : 'secondary'}
            icon={to === 'closed' ? 'archive' : to === 'resolved' ? 'check' : to === 'open' ? 'undo' : 'pending'}
            loading={move.isPending && move.variables?.to === to}
            disabled={move.isPending}
            onClick={() => (to === 'resolved' || to === 'closed' ? setAsked(to) : run(to))}
          >
            {t(moveLabel(incident.status, to))}
          </Button>
        ))}
      </div>
      <ConfirmDialog
        open={asked === 'resolved'}
        title={t('quality.incidents.resolve_title', { ref: incident.ref })}
        message={t('quality.incidents.resolve_text')}
        confirmLabel={t('quality.incidents.resolve')}
        confirmIcon="check"
        busy={move.isPending}
        onConfirm={confirmResolution}
        onCancel={() => {
          setAsked(null);
          setFailure('');
          setResolutionError('');
        }}
      >
        <div className="bv-stack">
          <Field label={t('quality.incidents.resolution')} error={resolutionError} required>
            <Textarea
              value={resolution}
              rows={4}
              maxLength={2000}
              data-autofocus
              onValueChange={(value) => {
                setResolution(value);
                setResolutionError('');
              }}
            />
          </Field>
          {failure ? <Alert tone="danger">{failure}</Alert> : null}
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={asked === 'closed'}
        title={t('quality.incidents.close_title', { ref: incident.ref })}
        message={t('quality.incidents.close_text')}
        confirmLabel={t('quality.incidents.close')}
        confirmIcon="archive"
        tone="danger"
        busy={move.isPending}
        onConfirm={() => run('closed')}
        onCancel={() => {
          setAsked(null);
          setFailure('');
        }}
      >
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </ConfirmDialog>
    </>
  );
}
