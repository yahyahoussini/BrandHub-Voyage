// The "who sleeps with whom" board of one plan: the travellers still to place, the rooms by size with their
// occupants and the rules they break, in words. A person is placed by dragging (pointer) or with the
// "Placer dans…" menu next to their name (keyboard, touch). Only a draft can be changed.
import { useMemo, useState, type DragEvent, type ReactNode } from 'react';
import { Alert, Badge, Button, Icon, Menu, StatusPill, cx, enumKey, useConfirm, useToast, type MenuItem } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import {
  useAddRooms,
  useAuto,
  useDeleteRoom,
  useInventoryOverride,
  useOverride,
  usePlace,
  useUnassign,
  useUpdateRoom,
  type AutoProposal,
  type Board,
  type Occupant,
  type Placement,
  type Room,
  type Traveller,
  type Violation,
} from './data';
import { AddRoomsDialog, ReasonDialog, RoomDialog } from './dialogs';
import { personName, refusedViolations, roomingErrorText, violationText } from './words';

interface Dragged {
  traveller: Traveller;
  /** The room they are in now, when already placed. */
  from: string | null;
}

interface PendingPlacement {
  placement: Placement;
  name: string;
  room: string;
  violations: Violation[];
}

interface PendingOverride {
  traveller: Occupant;
  violations: Violation[];
}

export function BoardView({ board }: { board: Board }) {
  const { t, lang, has } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const planId = board.plan.id;
  const editable = board.editable && can('rooming.write');
  const mayOverride = board.editable && can('rooming.override');

  const place = usePlace();
  const unassign = useUnassign();
  const override = useOverride();
  const inventoryOverride = useInventoryOverride();
  const addRooms = useAddRooms();
  const updateRoom = useUpdateRoom();
  const deleteRoom = useDeleteRoom();
  const auto = useAuto();

  const [dragged, setDragged] = useState<Dragged | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [pendingPlacement, setPendingPlacement] = useState<PendingPlacement | null>(null);
  const [pendingOverride, setPendingOverride] = useState<PendingOverride | null>(null);
  const [inventoryReasonOpen, setInventoryReasonOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [editRoom, setEditRoom] = useState<Room | null>(null);
  const [proposal, setProposal] = useState<AutoProposal | null>(null);

  const say = (error: unknown) => roomingErrorText(error, t, has);

  /** Every name on the board, for the sentences of the violations. */
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const room of board.rooms) for (const o of room.occupants) map.set(o.traveller_id, personName(o, lang));
    for (const group of board.unplaced) for (const traveller of group.travellers) map.set(traveller.traveller_id, personName(traveller, lang));
    return map;
  }, [board, lang]);

  const roomsBySize = useMemo(() => {
    const sizes = new Map<number, Room[]>();
    for (const room of board.rooms) sizes.set(room.capacity, [...(sizes.get(room.capacity) ?? []), room]);
    return [...sizes.entries()].sort(([a], [b]) => a - b);
  }, [board.rooms]);

  const placeIn = (traveller: Traveller, from: string | null, room: Room, reason?: string) => {
    if (from === room.id) return;
    const placement: Placement = { planId, kind: from === null ? 'assign' : 'move', traveller_id: traveller.traveller_id, room_id: room.id, ...(reason ? { override_reason: reason } : {}) };
    const name = personName(traveller, lang);
    place.mutate(placement, {
      onSuccess: () => {
        setPendingPlacement(null);
        toast.success(t(reason ? 'rooming.placed_with_reason' : 'rooming.placed', { name, room: room.label }));
      },
      onError: (error) => {
        const refused = refusedViolations(error);
        if (refused?.overridable && mayOverride && !reason) {
          setPendingPlacement({ placement, name, room: room.label, violations: refused.violations });
          return;
        }
        setPendingPlacement(null);
        toast.error(refused?.overridable && !mayOverride ? `${say(error)} ${t('rooming.needs_override_right')}` : say(error));
      },
    });
  };

  const takeOut = (traveller: Traveller) =>
    unassign.mutate(
      { planId, traveller_id: traveller.traveller_id },
      { onSuccess: () => toast.success(t('rooming.unplaced_done', { name: personName(traveller, lang) })), onError: (error) => toast.error(say(error)) },
    );

  const withdrawOverride = async (occupant: Occupant) => {
    const ok = await confirm({ title: t('rooming.override.withdraw_title', { name: personName(occupant, lang) }), message: t('rooming.override.withdraw_text'), confirmLabel: t('rooming.override.withdraw'), tone: 'danger' });
    if (!ok) return;
    override.mutate({ planId, traveller_id: occupant.traveller_id, reason: null }, { onSuccess: () => toast.success(t('rooming.override.withdrawn')), onError: (error) => toast.error(say(error)) });
  };

  const removeRoom = async (room: Room) => {
    const ok = await confirm({ title: t('rooming.rooms.delete_title', { label: room.label }), confirmLabel: t('common.delete'), tone: 'danger' });
    if (!ok) return;
    deleteRoom.mutate(room.id, { onSuccess: () => toast.success(t('common.deleted')), onError: (error) => toast.error(say(error)) });
  };

  const toggleFrozen = (room: Room) =>
    updateRoom.mutate(
      { roomId: room.id, patch: { is_frozen: !room.is_frozen } },
      { onSuccess: () => toast.success(t(room.is_frozen ? 'rooming.rooms.unfrozen' : 'rooming.rooms.frozen_done', { label: room.label })), onError: (error) => toast.error(say(error)) },
    );

  const runAuto = async (mode: 'all' | 'unplaced') => {
    if (mode === 'all') {
      const ok = await confirm({ title: t('rooming.auto.all_title'), message: t('rooming.auto.all_text'), confirmLabel: t('rooming.auto.all_confirm'), tone: 'danger' });
      if (!ok) return;
    }
    auto.mutate(
      { planId, mode },
      {
        onSuccess: (answer) => {
          setProposal(answer.proposal);
          toast.success(t('rooming.auto.done', { placed: answer.proposal.placed, rooms: answer.proposal.rooms_created }));
        },
        onError: (error) => toast.error(say(error)),
      },
    );
  };

  /** The rooms a person can be put in, by size, the size they bought first. */
  const placeMenu = (traveller: Traveller, from: string | null): MenuItem[] => {
    const sizes = [...roomsBySize].sort(([a], [b]) => Number(b === traveller.occupancy) - Number(a === traveller.occupancy));
    const items: MenuItem[] = [];
    for (const [capacity, rooms] of sizes) {
      const open = rooms.filter((room) => room.id !== from && !room.is_frozen);
      if (open.length === 0) continue;
      items.push({ type: 'heading', label: t(enumKey('occupancy', capacity)) });
      for (const room of open) {
        items.push({
          id: `place-${room.id}`,
          label: t('rooming.place_option', { label: room.label, count: room.beds_free, tag: room.gender_tag ? t(enumKey('room_gender_tag', room.gender_tag)) : '' }),
          icon: room.beds_free > 0 ? 'room' : 'warning',
          onSelect: () => placeIn(traveller, from, room),
        });
      }
    }
    return items;
  };

  // ── Pointer: drag a person onto a room, or back to the list of people to place ──
  const startDrag = (event: DragEvent, traveller: Traveller, from: string | null) => {
    event.dataTransfer?.setData('text/plain', traveller.traveller_id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    setDragged({ traveller, from });
  };
  const endDrag = () => {
    setDragged(null);
    setDropTarget(null);
  };
  const dropZone = (id: string, accept: (d: Dragged) => boolean, onDrop: (d: Dragged) => void) =>
    editable
      ? {
          onDragOver: (event: DragEvent) => {
            if (dragged && accept(dragged)) {
              event.preventDefault();
              if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
              setDropTarget(id);
            }
          },
          onDragLeave: () => setDropTarget((current) => (current === id ? null : current)),
          onDrop: (event: DragEvent) => {
            event.preventDefault();
            const current = dragged;
            endDrag();
            if (current && accept(current)) onDrop(current);
          },
        }
      : {};

  const unplacedCount = board.unplaced.reduce((sum, group) => sum + group.travellers.length, 0);
  const inventoryExceeded = board.violations.filter((v) => v.code === 'inventory_exceeded');

  return (
    <div className="bv-stack">
      {editable ? (
        <div className="bv-row">
          <Button icon="add" onClick={() => setAddOpen(true)}>
            {t('rooming.rooms.add')}
          </Button>
          <Menu
            label={t('rooming.auto.title')}
            icon="sparkles"
            iconOnly={false}
            variant="secondary"
            align="start"
            disabled={auto.isPending}
            items={[
              { id: 'auto-unplaced', label: t('rooming.auto.unplaced'), icon: 'sparkles', onSelect: () => void runAuto('unplaced'), disabled: unplacedCount === 0 },
              { id: 'auto-all', label: t('rooming.auto.all'), icon: 'refresh', tone: 'danger', onSelect: () => void runAuto('all') },
            ]}
          />
        </div>
      ) : null}

      {proposal ? <ProposalSummary proposal={proposal} onDismiss={() => setProposal(null)} /> : null}

      {board.violations.length > 0 || board.plan.inventory_override_reason ? (
        <section className="rooming-plan-rules" aria-label={t('rooming.plan_rules')}>
          <ul className="rooming-violations">
            {board.violations.map((violation, index) => (
              <ViolationLine key={`${violation.code}-${index}`} violation={violation} names={names} />
            ))}
          </ul>
          {board.plan.inventory_override_reason ? (
            <Alert
              tone="info"
              title={t('rooming.inventory.accepted', { name: board.plan.inventory_override_by_name ?? '—' })}
              actions={
                mayOverride ? (
                  <Button size="sm" onClick={() => inventoryOverride.mutate({ planId, reason: null }, { onSuccess: () => toast.success(t('rooming.override.withdrawn')), onError: (error) => toast.error(say(error)) })} loading={inventoryOverride.isPending}>
                    {t('rooming.override.withdraw')}
                  </Button>
                ) : null
              }
            >
              {board.plan.inventory_override_reason}
            </Alert>
          ) : null}
          {mayOverride && inventoryExceeded.some((v) => !v.overridden) ? (
            <Button icon="shield-check" onClick={() => setInventoryReasonOpen(true)}>
              {t('rooming.inventory.accept')}
            </Button>
          ) : null}
        </section>
      ) : null}

      <div className="rooming-board">
        <section
          className={cx('rooming-unplaced', dropTarget === 'unplaced' && 'rooming-drop--over')}
          aria-labelledby="rooming-unplaced-title"
          {...dropZone('unplaced', (d) => d.from !== null, (d) => takeOut(d.traveller))}
        >
          <h2 id="rooming-unplaced-title" className="rooming-section-title">
            {t('rooming.unplaced')} <Badge tone={unplacedCount > 0 ? 'warn' : 'neutral'}>{unplacedCount}</Badge>
          </h2>
          {unplacedCount === 0 ? (
            <p className="bv-muted">{t('rooming.unplaced_none')}</p>
          ) : (
            board.unplaced.map((group) => (
              <div key={`${group.booking_id}|${group.share_group ?? ''}`} className="rooming-group">
                <p className="rooming-group__title">
                  <span dir="ltr">{group.booking_ref}</span>
                  {group.share_group ? <span className="bv-muted"> · {t('rooming.share_group', { group: group.share_group })}</span> : null}
                </p>
                <ul className="rooming-people">
                  {group.travellers.map((traveller) => (
                    <PersonLine
                      key={traveller.traveller_id}
                      person={traveller}
                      names={names}
                      draggable={editable}
                      onDragStart={(event) => startDrag(event, traveller, null)}
                      onDragEnd={endDrag}
                      actions={editable && board.rooms.length > 0 ? <Menu label={t('rooming.place_in', { name: personName(traveller, lang) })} icon="room" size="sm" items={placeMenu(traveller, null)} /> : null}
                    />
                  ))}
                </ul>
              </div>
            ))
          )}
          {editable && board.rooms.length === 0 && unplacedCount > 0 ? <p className="bv-muted">{t('rooming.no_rooms_hint')}</p> : null}
        </section>

        <div className="rooming-rooms">
          {board.rooms.length === 0 ? (
            <p className="bv-muted">{t('rooming.rooms.none')}</p>
          ) : (
            roomsBySize.map(([capacity, rooms]) => (
              <section key={capacity} aria-labelledby={`rooming-size-${capacity}`} className="bv-stack bv-stack--sm">
                <h2 id={`rooming-size-${capacity}`} className="rooming-section-title">
                  {t(enumKey('occupancy', capacity))} <Badge>{rooms.length}</Badge>
                </h2>
                <div className="rooming-room-grid">
                  {rooms.map((room) => (
                    <RoomCard
                      key={room.id}
                      room={room}
                      names={names}
                      editable={editable}
                      mayOverride={mayOverride}
                      over={dropTarget === room.id}
                      dropProps={dropZone(room.id, (d) => d.from !== room.id && !room.is_frozen, (d) => placeIn(d.traveller, d.from, room))}
                      onDragStart={(event, occupant) => startDrag(event, occupant, room.id)}
                      onDragEnd={endDrag}
                      placeMenu={(occupant) => placeMenu(occupant, room.id)}
                      onTakeOut={takeOut}
                      onOverride={(occupant, violations) => setPendingOverride({ traveller: occupant, violations })}
                      onWithdrawOverride={(occupant) => void withdrawOverride(occupant)}
                      onEdit={() => setEditRoom(room)}
                      onToggleFrozen={() => toggleFrozen(room)}
                      onDelete={() => void removeRoom(room)}
                    />
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </div>

      <ReasonDialog
        open={pendingPlacement !== null}
        title={t('rooming.override.place_title', { name: pendingPlacement?.name ?? '', room: pendingPlacement?.room ?? '' })}
        confirmLabel={t('rooming.override.place_confirm')}
        busy={place.isPending}
        onCancel={() => setPendingPlacement(null)}
        onConfirm={(reason) => {
          if (!pendingPlacement) return;
          const { placement } = pendingPlacement;
          const traveller = findTraveller(board, placement.traveller_id);
          const room = board.rooms.find((r) => r.id === placement.room_id);
          if (traveller && room) placeIn(traveller, placement.kind === 'move' ? (roomOf(board, placement.traveller_id) ?? null) : null, room, reason);
        }}
      >
        <p>{t('rooming.override.place_text')}</p>
        <ul className="rooming-violations">
          {pendingPlacement?.violations.map((violation, index) => <ViolationLine key={`${violation.code}-${index}`} violation={violation} names={names} />)}
        </ul>
      </ReasonDialog>

      <ReasonDialog
        open={pendingOverride !== null}
        title={t('rooming.override.title', { name: pendingOverride ? personName(pendingOverride.traveller, lang) : '' })}
        confirmLabel={t('rooming.override.confirm')}
        busy={override.isPending}
        onCancel={() => setPendingOverride(null)}
        onConfirm={(reason) => {
          if (!pendingOverride) return;
          override.mutate(
            { planId, traveller_id: pendingOverride.traveller.traveller_id, reason },
            {
              onSuccess: () => {
                setPendingOverride(null);
                toast.success(t('rooming.override.recorded'));
              },
              onError: (error) => toast.error(say(error)),
            },
          );
        }}
      >
        <ul className="rooming-violations">
          {pendingOverride?.violations.map((violation, index) => <ViolationLine key={`${violation.code}-${index}`} violation={violation} names={names} />)}
        </ul>
      </ReasonDialog>

      <ReasonDialog
        open={inventoryReasonOpen}
        title={t('rooming.inventory.accept')}
        confirmLabel={t('rooming.override.confirm')}
        busy={inventoryOverride.isPending}
        onCancel={() => setInventoryReasonOpen(false)}
        onConfirm={(reason) =>
          inventoryOverride.mutate(
            { planId, reason },
            {
              onSuccess: () => {
                setInventoryReasonOpen(false);
                toast.success(t('rooming.override.recorded'));
              },
              onError: (error) => toast.error(say(error)),
            },
          )
        }
      >
        <ul className="rooming-violations">
          {inventoryExceeded.map((violation, index) => (
            <ViolationLine key={index} violation={violation} names={names} />
          ))}
        </ul>
      </ReasonDialog>

      <AddRoomsDialog
        open={addOpen}
        busy={addRooms.isPending}
        onClose={() => setAddOpen(false)}
        onSubmit={(rooms, fail) =>
          addRooms.mutate(
            { planId, rooms },
            {
              onSuccess: (answer) => {
                setAddOpen(false);
                toast.success(t('rooming.rooms.added', { count: answer.rooms.length }));
              },
              onError: (error) => {
                if (Object.keys(fail(error)).length === 0) toast.error(say(error));
              },
            },
          )
        }
      />

      <RoomDialog
        room={editRoom}
        busy={updateRoom.isPending}
        onClose={() => setEditRoom(null)}
        onSubmit={(patch, fail) =>
          editRoom &&
          updateRoom.mutate(
            { roomId: editRoom.id, patch },
            {
              onSuccess: () => {
                setEditRoom(null);
                toast.success(t('common.saved'));
              },
              onError: (error) => {
                if (Object.keys(fail(error)).length === 0) toast.error(say(error));
              },
            },
          )
        }
      />
    </div>
  );
}

function findTraveller(board: Board, travellerId: string): Traveller | undefined {
  for (const room of board.rooms) {
    const found = room.occupants.find((o) => o.traveller_id === travellerId);
    if (found) return found;
  }
  for (const group of board.unplaced) {
    const found = group.travellers.find((o) => o.traveller_id === travellerId);
    if (found) return found;
  }
  return undefined;
}

function roomOf(board: Board, travellerId: string): string | undefined {
  return board.rooms.find((room) => room.occupants.some((o) => o.traveller_id === travellerId))?.id;
}

/** One rule broken (or accepted), with its level in words and an icon: colour never speaks alone. */
export function ViolationLine({ violation, names }: { violation: Violation; names: ReadonlyMap<string, string> }) {
  const { t, lang } = useI18n();
  if (violation.code === 'underfilled') {
    return <li className="rooming-violation rooming-violation--quiet">{violationText(violation, names, t, lang)}</li>;
  }
  const state = violation.overridden ? 'accepted' : violation.level;
  return (
    <li className={cx('rooming-violation', `rooming-violation--${state}`)}>
      <Icon name={violation.overridden ? 'shield-check' : violation.level === 'blocking' ? 'alert' : 'warning'} size={16} />
      <span>
        <strong>{t(`rooming.level.${state}`)}</strong> {violationText(violation, names, t, lang)}
        {!violation.overridden && violation.level === 'warning' && violation.blocks_publish ? <span className="bv-muted"> {t('rooming.blocks_publish')}</span> : null}
      </span>
    </li>
  );
}

function ProposalSummary({ proposal, onDismiss }: { proposal: AutoProposal; onDismiss: () => void }) {
  const { t } = useI18n();
  return (
    <Alert tone={proposal.unplaced.length > 0 ? 'warn' : 'ok'} title={t('rooming.auto.summary', { placed: proposal.placed, rooms: proposal.rooms_created })} onDismiss={onDismiss}>
      {proposal.unplaced.length > 0 ? (
        <>
          <p>{t('rooming.auto.left_out')}</p>
          <ul>
            {proposal.unplaced.map((line) => (
              <li key={line.traveller_id}>
                {line.name} (<span dir="ltr">{line.booking_ref}</span>) — {t(`rooming.auto.code.${line.code}`)}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>{t('rooming.auto.everyone')}</p>
      )}
    </Alert>
  );
}

interface PersonLineProps {
  person: Traveller | Occupant;
  names: ReadonlyMap<string, string>;
  draggable: boolean;
  onDragStart: (event: DragEvent) => void;
  onDragEnd: () => void;
  actions: ReactNode;
}

/** A person: name, sex, age, fare, file; what was accepted for them; the menu that places them. */
function PersonLine({ person, names, draggable, onDragStart, onDragEnd, actions }: PersonLineProps) {
  const { t, lang } = useI18n();
  const occupant = 'assignment_id' in person ? person : null;
  const relatives = person.family
    .map((tie) => {
      const name = names.get(tie.traveller_id);
      return name ? t('rooming.relation', { relation: t(enumKey('person_relation', tie.relation)), name }) : null;
    })
    .filter((text): text is string => text !== null);
  return (
    <li className={cx('rooming-person', draggable && 'rooming-person--draggable', occupant?.gone && 'rooming-person--gone')} draggable={draggable} onDragStart={draggable ? onDragStart : undefined} onDragEnd={onDragEnd}>
      {draggable ? <Icon name="grid" size={16} className="rooming-person__handle" /> : null}
      <div className="rooming-person__body">
        <p className="rooming-person__name">
          {personName(person, lang)}
          {person.is_lead ? <span className="bv-muted"> · {t('rooming.lead')}</span> : null}
        </p>
        <p className="rooming-person__facts">
          <span>{person.sex ? t(`rooming.sex.${person.sex}`) : <strong className="rooming-text-danger">{t('rooming.sex.unknown')}</strong>}</span>
          {person.age !== null ? <span>{t('rooming.age', { count: person.age })}</span> : null}
          <span>{t(enumKey('pax_type', person.pax_type))}</span>
          {person.occupancy > 0 ? <span>{t('rooming.bought', { size: t(enumKey('occupancy', person.occupancy)) })}</span> : null}
          <span dir="ltr">{person.booking_ref}</span>
        </p>
        {relatives.length > 0 ? <p className="rooming-person__facts">{relatives.join(' · ')}</p> : null}
        {occupant?.gone ? (
          <StatusPill tone="danger" icon="user-off">
            {t('rooming.gone')}
          </StatusPill>
        ) : null}
        {occupant?.override ? (
          <p className="rooming-person__override">
            <Icon name="shield-check" size={14} /> {t('rooming.override.by', { name: occupant.override.by_name ?? '—' })} {occupant.override.reason}
          </p>
        ) : null}
      </div>
      {actions}
    </li>
  );
}

interface RoomCardProps {
  room: Room;
  names: ReadonlyMap<string, string>;
  editable: boolean;
  mayOverride: boolean;
  over: boolean;
  dropProps: object;
  onDragStart: (event: DragEvent, occupant: Occupant) => void;
  onDragEnd: () => void;
  placeMenu: (occupant: Occupant) => MenuItem[];
  onTakeOut: (occupant: Occupant) => void;
  onOverride: (occupant: Occupant, violations: Violation[]) => void;
  onWithdrawOverride: (occupant: Occupant) => void;
  onEdit: () => void;
  onToggleFrozen: () => void;
  onDelete: () => void;
}

function RoomCard({ room, names, editable, mayOverride, over, dropProps, onDragStart, onDragEnd, placeMenu, onTakeOut, onOverride, onWithdrawOverride, onEdit, onToggleFrozen, onDelete }: RoomCardProps) {
  const { t, lang } = useI18n();
  const blocking = room.violations.some((v) => v.blocks_publish);
  return (
    <article className={cx('rooming-room', blocking && 'rooming-room--blocking', over && 'rooming-drop--over', room.is_frozen && 'rooming-room--frozen')} aria-label={t('rooming.room_name', { label: room.label })} {...dropProps}>
      <header className="rooming-room__head">
        <div className="bv-grow">
          <h3 className="rooming-room__label" dir="ltr">
            {room.label}
          </h3>
          <p className="rooming-room__facts">
            <span>{t('rooming.beds', { used: room.beds_used, capacity: room.capacity })}</span>
            {room.hotel_room_no ? <span>{t('rooming.hotel_room_no', { number: room.hotel_room_no })}</span> : null}
            {room.floor ? <span>{t('rooming.floor', { floor: room.floor })}</span> : null}
          </p>
        </div>
        {editable ? (
          <Menu
            label={t('rooming.room_actions', { label: room.label })}
            size="sm"
            items={[
              { id: 'edit', label: t('common.edit'), icon: 'edit', onSelect: onEdit },
              { id: 'freeze', label: t(room.is_frozen ? 'rooming.rooms.unfreeze' : 'rooming.rooms.freeze'), icon: room.is_frozen ? 'unlock' : 'lock', onSelect: onToggleFrozen },
              { id: 'delete', label: t('common.delete'), icon: 'delete', tone: 'danger', onSelect: onDelete, hidden: room.occupants.length > 0 || room.is_frozen },
            ]}
          />
        ) : null}
      </header>
      <div className="rooming-room__tags">
        {room.gender_tag ? (
          <StatusPill tone="info" icon={room.gender_tag_auto ? 'users' : 'lock'}>
            {t(room.gender_tag_auto ? 'rooming.tag.auto' : 'rooming.tag.chosen', { tag: t(enumKey('room_gender_tag', room.gender_tag)) })}
          </StatusPill>
        ) : null}
        {room.is_frozen ? (
          <StatusPill tone="neutral" icon="lock">
            {t('rooming.rooms.frozen')}
          </StatusPill>
        ) : null}
        {room.auto_made ? (
          <StatusPill tone="neutral" icon="sparkles">
            {t('rooming.rooms.auto_made')}
          </StatusPill>
        ) : null}
      </div>
      {room.auto_reason ? <p className="rooming-room__note bv-muted">{room.auto_reason}</p> : null}
      {room.notes ? <p className="rooming-room__note">{room.notes}</p> : null}
      {room.occupants.length === 0 ? (
        <p className="bv-muted rooming-room__empty">{t(editable ? 'rooming.room_empty_drop' : 'rooming.room_empty')}</p>
      ) : (
        <ul className="rooming-people">
          {room.occupants.map((occupant) => {
            const open = room.violations.filter((v) => v.overridable && !v.overridden && v.traveller_ids.includes(occupant.traveller_id));
            const name = personName(occupant, lang);
            const draggable = editable && !room.is_frozen;
            const items: MenuItem[] = [
              ...(draggable ? [{ type: 'heading' as const, label: t('rooming.move_to') }, ...placeMenu(occupant)] : []),
              ...(draggable ? [{ type: 'separator' as const }, { id: 'out', label: t('rooming.take_out'), icon: 'remove' as const, onSelect: () => onTakeOut(occupant) }] : []),
              { id: 'override', label: t('rooming.override.action'), icon: 'shield-check', onSelect: () => onOverride(occupant, open), hidden: !(mayOverride && !room.is_frozen && open.length > 0) },
              { id: 'withdraw', label: t('rooming.override.withdraw'), icon: 'undo', tone: 'danger', onSelect: () => onWithdrawOverride(occupant), hidden: !(mayOverride && !room.is_frozen && occupant.override) },
            ];
            const visible = items.some((item) => item.type !== 'heading' && item.type !== 'separator' && !item.hidden);
            return (
              <PersonLine
                key={occupant.traveller_id}
                person={occupant}
                names={names}
                draggable={draggable}
                onDragStart={(event) => onDragStart(event, occupant)}
                onDragEnd={onDragEnd}
                actions={visible ? <Menu label={t('rooming.person_actions', { name })} size="sm" items={items} /> : null}
              />
            );
          })}
        </ul>
      )}
      {room.violations.length > 0 ? (
        <ul className="rooming-violations">
          {room.violations.map((violation, index) => (
            <ViolationLine key={`${violation.code}-${index}`} violation={violation} names={names} />
          ))}
        </ul>
      ) : null}
    </article>
  );
}
