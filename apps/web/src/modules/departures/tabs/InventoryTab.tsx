// Room inventory: for each stay, how many rooms of each size the agency holds at the hotel, how many it gave back
// and until when it may give more back. One save replaces the whole inventory (PUT /departures/:id/inventory).
// The night cost is shown and sent only by users holding departures.costs: the server keeps it for the others.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Card, DateInput, DateText, EmptyState, Input, MoneyInput, Select, StatusPill, enumKey, useToast } from '@voyage/ui';
import { useAuth } from '../../../core/auth';
import { useI18n } from '../../../core/i18n';
import { OCCUPANCIES, useSaveInventory, type DepartureDetail, type InventoryLine, type InventoryLineInput, type Stay } from '../data';
import { currencyOptions, useSay } from '../lib';
import type { DepartureTab } from '../DeparturePage';

interface Line {
  count: string;
  released: string;
  release: string;
  cost: number | null;
  currency: string;
}

const lineKey = (stayId: string, capacity: number): string => `${stayId}|${capacity}`;
const EMPTY: Line = { count: '', released: '', release: '', cost: null, currency: 'SAR' };

function linesOf(inventory: InventoryLine[]): Record<string, Line> {
  return Object.fromEntries(
    inventory.map((line) => [
      lineKey(line.stay_id, line.room_capacity),
      { count: String(line.rooms_count), released: line.rooms_released > 0 ? String(line.rooms_released) : '', release: line.release_date ?? '', cost: line.cost_per_night_minor ?? null, currency: line.cost_currency ?? 'SAR' },
    ]),
  );
}

/** A whole number of rooms typed in a box: the number (0 when left empty), or null when it is not one. */
function rooms(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return 0;
  if (!/^\d{1,4}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value <= 5000 ? value : null;
}

const signatureOf = (lines: Record<string, Line>): string =>
  Object.entries(lines)
    .filter(([, line]) => (rooms(line.count) ?? -1) !== 0)
    .map(([key, line]) => `${key}=${line.count.trim()}/${rooms(line.released) ?? line.released}/${line.release}/${line.cost ?? ''}/${line.cost === null ? '' : line.currency}`)
    .sort()
    .join(';');

export interface InventoryTabProps {
  departure: DepartureDetail;
  editable: boolean;
  onOpenTab: (tab: DepartureTab) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function InventoryTab({ departure, editable, onOpenTab, onDirtyChange }: InventoryTabProps) {
  const { t } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const say = useSay();
  const save = useSaveInventory(departure.id);
  const seesCosts = can('departures.costs');
  const stays = useMemo(() => [...departure.stays].sort((a, b) => a.seq - b.seq), [departure.stays]);
  const [lines, setLines] = useState(() => linesOf(departure.inventory));
  const [saved, setSaved] = useState(() => signatureOf(linesOf(departure.inventory)));
  const [moreSizes, setMoreSizes] = useState<number[]>([]);
  const [invalidCost, setInvalidCost] = useState<Record<string, boolean>>({});
  const [failure, setFailure] = useState('');
  const dirty = signatureOf(lines) !== saved;

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // The table follows the server (a refresh, a stay removed) as long as nothing typed here would be lost.
  const serverLines = useRef(departure.inventory);
  serverLines.current = departure.inventory;
  const serverSignature = signatureOf(linesOf(departure.inventory));
  useEffect(() => {
    if (dirtyRef.current) return;
    setLines(linesOf(serverLines.current));
    setSaved(signatureOf(linesOf(serverLines.current)));
  }, [serverSignature]);

  // Room sizes offered: those the price grid sells, those already held, and any the person adds.
  const sizes = useMemo(() => {
    const found = new Set<number>(moreSizes);
    for (const price of departure.prices) if (price.occupancy > 0) found.add(price.occupancy);
    for (const line of departure.inventory) found.add(line.room_capacity);
    if (found.size === 0) for (const usual of [2, 3, 4]) found.add(usual);
    return [...found].sort((a, b) => a - b);
  }, [departure.prices, departure.inventory, moreSizes]);
  const otherSizes = OCCUPANCIES.filter((size) => !sizes.includes(size));

  if (stays.length === 0) {
    return (
      <Card>
        <EmptyState
          icon="room"
          title={t('departures.inventory.no_stays')}
          description={t('departures.inventory.no_stays_hint')}
          action={
            <Button icon="hotel" onClick={() => onOpenTab('stays')}>
              {t('departures.inventory.go_stays')}
            </Button>
          }
        />
      </Card>
    );
  }

  const lineOf = (stayId: string, capacity: number): Line => lines[lineKey(stayId, capacity)] ?? EMPTY;
  const patch = (stayId: string, capacity: number, change: Partial<Line>) => {
    setFailure('');
    setLines((before) => ({ ...before, [lineKey(stayId, capacity)]: { ...(before[lineKey(stayId, capacity)] ?? EMPTY), ...change } }));
  };
  const problemOf = (line: Line): string | null => {
    const count = rooms(line.count);
    const released = rooms(line.released);
    if (count === null || released === null) return t('departures.inventory.rooms_invalid');
    if (released > count) return t('departures.rule.released_over_count');
    return null;
  };
  const bedsOf = (stay: Stay): number =>
    sizes.reduce((sum, size) => {
      const line = lineOf(stay.id, size);
      return sum + Math.max(0, (rooms(line.count) ?? 0) - (rooms(line.released) ?? 0)) * size;
    }, 0);

  const submit = () => {
    const items: InventoryLineInput[] = [];
    for (const stay of stays) {
      for (const size of sizes) {
        const line = lineOf(stay.id, size);
        if (problemOf(line) !== null || invalidCost[lineKey(stay.id, size)]) {
          setFailure(t('departures.inventory.fix_first', { stay: stay.hotel_name ?? stay.city, room: t(enumKey('occupancy', size)) }));
          return;
        }
        const count = rooms(line.count) ?? 0;
        // No rooms: the line is left out, which removes it.
        if (count === 0) continue;
        items.push({
          stay_id: stay.id,
          room_capacity: size,
          rooms_count: count,
          rooms_released: rooms(line.released) ?? 0,
          release_date: line.release === '' ? null : line.release,
          ...(seesCosts ? { cost_per_night_minor: line.cost, cost_currency: line.currency } : {}),
        });
      }
    }
    setFailure('');
    save.mutate(items, {
      onSuccess: (answer) => {
        setLines(linesOf(answer.items));
        setSaved(signatureOf(linesOf(answer.items)));
        toast.success(t('departures.inventory.saved'));
      },
      onError: (error) => setFailure(say(error)),
    });
  };

  return (
    <div className="bv-stack">
      <div className="departures-tab-head">
        <p className="departures-tab-head__text">{t('departures.inventory.intro')}</p>
        {editable && otherSizes.length > 0 ? (
          <Select
            value=""
            onChange={(size) => size !== '' && setMoreSizes((before) => [...before, Number(size)])}
            placeholder={t('departures.inventory.add_size')}
            options={otherSizes.map((size) => ({ value: String(size), label: t('departures.prices.room_of', { room: t(enumKey('occupancy', size)), count: size }) }))}
            aria-label={t('departures.inventory.add_size')}
          />
        ) : null}
      </div>

      {stays.map((stay, index) => {
        const beds = bedsOf(stay);
        const everyone = stay.tier_id === null && departure.capacity !== null;
        return (
          <Card
            key={stay.id}
            title={`${index + 1}. ${stay.hotel_name ?? t('departures.stays.hotel_to_choose')} · ${stay.city}`}
            subtitle={
              <>
                <DateText value={stay.check_in} /> → <DateText value={stay.check_out} /> · {t('departures.nights', { count: stay.nights })} · {stay.tier_code ?? t('departures.stays.all_tiers')}
              </>
            }
            footer={
              <div className="departures-rooms-total">
                <span>{t('departures.inventory.beds_held', { count: beds })}</span>
                {everyone && departure.capacity !== null ? (
                  beds >= departure.capacity ? (
                    <StatusPill tone="ok" icon="check">
                      {t('departures.inventory.enough', { count: departure.capacity })}
                    </StatusPill>
                  ) : (
                    <StatusPill tone="warn" icon="warning">
                      {t('departures.inventory.short', { missing: departure.capacity - beds, count: departure.capacity })}
                    </StatusPill>
                  )
                ) : null}
              </div>
            }
          >
            <div className="departures-rooms-scroll">
              <table className="departures-rooms">
                <caption className="bv-sr-only">{t('departures.inventory.caption', { stay: stay.hotel_name ?? stay.city })}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('departures.inventory.room')}</th>
                    <th scope="col">{t('departures.inventory.rooms_count')}</th>
                    <th scope="col">{t('departures.inventory.rooms_released')}</th>
                    <th scope="col">{t('departures.inventory.release_date')}</th>
                    {seesCosts ? <th scope="col">{t('departures.inventory.cost')}</th> : null}
                    {seesCosts ? <th scope="col">{t('common.currency')}</th> : null}
                    <th scope="col" className="departures-rooms__beds">
                      {t('departures.inventory.beds')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sizes.map((size) => {
                    const line = lineOf(stay.id, size);
                    const problem = problemOf(line);
                    const held = Math.max(0, (rooms(line.count) ?? 0) - (rooms(line.released) ?? 0));
                    const name = `${stay.hotel_name ?? stay.city} · ${t(enumKey('occupancy', size))}`;
                    const none = (rooms(line.count) ?? 1) === 0;
                    return (
                      <tr key={size}>
                        <th scope="row" className="departures-rooms__size">
                          {t('departures.prices.room_of', { room: t(enumKey('occupancy', size)), count: size })}
                          {problem ? (
                            <span className="bv-field__error" role="alert">
                              {problem}
                            </span>
                          ) : null}
                        </th>
                        <td data-label={t('departures.inventory.rooms_count')} className="departures-rooms__count">
                          {editable ? (
                            <Input value={line.count} onValueChange={(count) => patch(stay.id, size, { count })} inputMode="numeric" dir="ltr" maxLength={4} placeholder="0" invalid={rooms(line.count) === null} aria-label={`${name} · ${t('departures.inventory.rooms_count')}`} />
                          ) : (
                            <span className="bv-num">{rooms(line.count) ?? 0}</span>
                          )}
                        </td>
                        <td data-label={t('departures.inventory.rooms_released')} className="departures-rooms__count">
                          {editable ? (
                            <Input
                              value={line.released}
                              onValueChange={(released) => patch(stay.id, size, { released })}
                              inputMode="numeric"
                              dir="ltr"
                              maxLength={4}
                              placeholder="0"
                              disabled={none}
                              invalid={problem !== null && rooms(line.count) !== null}
                              aria-label={`${name} · ${t('departures.inventory.rooms_released')}`}
                            />
                          ) : (
                            <span className="bv-num">{rooms(line.released) ?? 0}</span>
                          )}
                        </td>
                        <td data-label={t('departures.inventory.release_date')}>
                          {editable ? (
                            <DateInput value={line.release} onChange={(release) => patch(stay.id, size, { release })} max={stay.check_in} disabled={none} aria-label={`${name} · ${t('departures.inventory.release_date')}`} />
                          ) : line.release ? (
                            <DateText value={line.release} />
                          ) : (
                            <span className="bv-muted">—</span>
                          )}
                        </td>
                        {seesCosts ? (
                          <td data-label={t('departures.inventory.cost')}>
                            <MoneyInput
                              value={line.cost}
                              onChange={(cost) => patch(stay.id, size, { cost })}
                              currency={null}
                              disabled={!editable || none}
                              onValidityChange={(bad) => setInvalidCost((before) => ({ ...before, [lineKey(stay.id, size)]: bad }))}
                              aria-label={`${name} · ${t('departures.inventory.cost')}`}
                            />
                          </td>
                        ) : null}
                        {seesCosts ? (
                          <td data-label={t('common.currency')}>
                            <Select
                              value={line.currency}
                              onChange={(currency) => currency !== '' && patch(stay.id, size, { currency })}
                              options={currencyOptions(line.currency)}
                              disabled={!editable || none}
                              aria-label={`${name} · ${t('common.currency')}`}
                            />
                          </td>
                        ) : null}
                        <td data-label={t('departures.inventory.beds')} className="departures-rooms__beds">
                          <span className="bv-num">{held * size}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        );
      })}

      {failure ? <Alert tone="danger">{failure}</Alert> : null}

      {editable ? (
        <div className="departures-grid-foot">
          <p className="departures-grid-foot__state" role="status">
            {dirty ? t('departures.inventory.unsaved') : t('departures.inventory.all_saved')}
          </p>
          <div className="bv-row">
            {dirty ? (
              <Button
                variant="ghost"
                icon="undo"
                disabled={save.isPending}
                onClick={() => {
                  setFailure('');
                  setLines(linesOf(departure.inventory));
                }}
              >
                {t('departures.prices.discard')}
              </Button>
            ) : null}
            <Button variant="primary" icon="save" onClick={submit} loading={save.isPending} disabled={!dirty}>
              {t('departures.inventory.save')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
