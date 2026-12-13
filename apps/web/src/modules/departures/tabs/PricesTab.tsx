// The price grid: one block per tier, a line for adults and one for children with a bed, a column per room size
// (largest room first: the cheapest price leads), then the two prices that do not depend on the room: child without
// bed and infant. It is typed like a sheet: arrows and Enter move between cells, a block copied from a spreadsheet
// can be pasted, Escape gives a cell its saved value back. One save replaces the whole grid (PUT /departures/:id/prices).
// On a phone each tier becomes a card with one price per line.
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import type { PaxType } from '@voyage/shared';
import { Alert, Button, Checkbox, EmptyState, Card, Money, StatusPill, amountText, enumKey, parseAmount, useToast } from '@voyage/ui';
import { useI18n } from '../../../core/i18n';
import { OCCUPANCIES, useSavePrices, type DepartureDetail, type PriceCell, type PriceRow, type Tier } from '../data';
import { cellKey, priceMap, useSay } from '../lib';
import type { DepartureTab } from '../DeparturePage';

/** Room sizes shown when nothing says otherwise: the four every Umrah offer is quoted in. */
const USUAL_OCCUPANCIES = [4, 3, 2, 1];
const ROOM_LINES = ['adult', 'child_with_bed'] as const;
const FLAT_TYPES = ['child_no_bed', 'infant'] as const;

interface CellRef {
  key: string;
  tier: Tier;
  paxType: PaxType;
  occupancy: number;
}

const textsOf = (prices: PriceRow[]): Record<string, string> =>
  Object.fromEntries(prices.map((price) => [cellKey(price.tier_id, price.pax_type, price.occupancy), amountText(price.price_minor)]));

const signatureOf = (prices: PriceRow[]): string =>
  prices
    .map((price) => `${cellKey(price.tier_id, price.pax_type, price.occupancy)}=${price.price_minor}`)
    .sort()
    .join(';');

export interface PricesTabProps {
  departure: DepartureDetail;
  editable: boolean;
  onOpenTab: (tab: DepartureTab) => void;
  /** Tells the page that typed prices are not saved yet, so it can ask before another tab replaces the grid. */
  onDirtyChange?: (dirty: boolean) => void;
}

export function PricesTab({ departure, editable, onOpenTab, onDirtyChange }: PricesTabProps) {
  const { t, dir } = useI18n();
  const toast = useToast();
  const say = useSay();
  const save = useSavePrices(departure.id);
  const tiers = useMemo(() => [...departure.tiers].sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code)), [departure.tiers]);
  const [baseline, setBaseline] = useState(() => priceMap(departure.prices));
  const [texts, setTexts] = useState(() => textsOf(departure.prices));
  const [extraOccupancies, setExtraOccupancies] = useState<number[]>([]);
  const [hiddenUsual, setHiddenUsual] = useState<number[]>([]);
  const [failure, setFailure] = useState('');
  const inputs = useRef(new Map<string, HTMLInputElement>());

  // ── What changed, what is not an amount ──
  const parsed = useMemo(() => {
    const values = new Map<string, number>();
    const invalid = new Set<string>();
    for (const [key, text] of Object.entries(texts)) {
      const amount = parseAmount(text);
      if (!amount.ok) invalid.add(key);
      else if (amount.minor !== null) values.set(key, amount.minor);
    }
    return { values, invalid };
  }, [texts]);
  const changed = useMemo(() => {
    const keys = new Set<string>();
    for (const [key, minor] of parsed.values) if (baseline.get(key) !== minor) keys.add(key);
    for (const key of baseline.keys()) if (!parsed.values.has(key)) keys.add(key);
    for (const key of parsed.invalid) keys.add(key);
    return keys;
  }, [parsed, baseline]);
  const dirty = changed.size > 0;

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // The grid follows the server (a refresh, a tier added elsewhere) as long as nothing typed here would be lost.
  // Only a change of the saved prices matters, not the identity of the array a refresh brings.
  const serverPrices = useRef(departure.prices);
  serverPrices.current = departure.prices;
  const serverSignature = signatureOf(departure.prices);
  useEffect(() => {
    if (dirtyRef.current) return;
    setBaseline(priceMap(serverPrices.current));
    setTexts(textsOf(serverPrices.current));
  }, [serverSignature]);

  // A browser asked to close or reload with unsaved prices asks first.
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // ── Columns ──
  const inUse = (occupancy: number): boolean =>
    tiers.some((tier) => ROOM_LINES.some((paxType) => (texts[cellKey(tier.id, paxType, occupancy)] ?? '').trim() !== '' || baseline.has(cellKey(tier.id, paxType, occupancy))));
  const occupancies = [...OCCUPANCIES].reverse().filter((occupancy) => inUse(occupancy) || extraOccupancies.includes(occupancy) || (USUAL_OCCUPANCIES.includes(occupancy) && !hiddenUsual.includes(occupancy)));
  const toggleOccupancy = (occupancy: number, show: boolean) => {
    if (USUAL_OCCUPANCIES.includes(occupancy)) setHiddenUsual((before) => (show ? before.filter((value) => value !== occupancy) : [...before, occupancy]));
    else setExtraOccupancies((before) => (show ? [...before, occupancy] : before.filter((value) => value !== occupancy)));
  };

  // ── The cells as a matrix, for the keyboard and for pasting ──
  // Two rows per tier (adult, child with bed); the two flat prices sit on the tier's first row.
  const matrix: (CellRef | null)[][] = [];
  for (const tier of tiers) {
    for (const paxType of ROOM_LINES) {
      matrix.push([
        ...occupancies.map((occupancy) => ({ key: cellKey(tier.id, paxType, occupancy), tier, paxType, occupancy })),
        ...FLAT_TYPES.map((flat) => (paxType === 'adult' ? { key: cellKey(tier.id, flat, 0), tier, paxType: flat, occupancy: 0 } : null)),
      ]);
    }
  }
  const columnCount = occupancies.length + FLAT_TYPES.length;

  const focusCell = (key: string) => {
    const input = inputs.current.get(key);
    if (!input) return;
    input.focus();
    input.select();
  };
  const go = (row: number, column: number, byRow: number, byColumn: number) => {
    let r = row + byRow;
    let c = column + byColumn;
    while (r >= 0 && r < matrix.length && c >= 0 && c < columnCount) {
      const cell = matrix[r]?.[c];
      if (cell) {
        focusCell(cell.key);
        return;
      }
      // An empty place is the child line under a flat price: sideways it belongs to the line above, up and down it is skipped.
      if (byColumn !== 0) r -= 1;
      else r += byRow;
    }
  };

  const setText = (key: string, text: string) => {
    setFailure('');
    setTexts((before) => ({ ...before, [key]: text }));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>, row: number, column: number, key: string) => {
    const input = event.currentTarget;
    const all = input.selectionStart === 0 && input.selectionEnd === input.value.length;
    const sideways = dir === 'rtl' ? -1 : 1;
    if (event.key === 'ArrowDown' || (event.key === 'Enter' && !event.shiftKey)) {
      event.preventDefault();
      go(row, column, 1, 0);
    } else if (event.key === 'ArrowUp' || (event.key === 'Enter' && event.shiftKey)) {
      event.preventDefault();
      go(row, column, -1, 0);
    } else if (event.key === 'ArrowLeft' && (all || input.selectionEnd === 0)) {
      event.preventDefault();
      go(row, column, 0, -sideways);
    } else if (event.key === 'ArrowRight' && (all || input.selectionStart === input.value.length)) {
      event.preventDefault();
      go(row, column, 0, sideways);
    } else if (event.key === 'Escape' && (texts[key] ?? '') !== amountText(baseline.get(key))) {
      // Escape first gives the cell its saved value back; a second Escape is left to whatever is around.
      event.stopPropagation();
      setText(key, amountText(baseline.get(key)));
    }
  };

  /** A block copied from a sheet (tabs between cells, one line per row) fills the grid from the cell it is pasted in. */
  const onPaste = (event: ClipboardEvent<HTMLInputElement>, row: number, column: number) => {
    const text = event.clipboardData.getData('text');
    if (!/[\t\n]/.test(text.trim())) return;
    event.preventDefault();
    const lines = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n');
    setFailure('');
    setTexts((before) => {
      const next = { ...before };
      lines.forEach((line, i) => {
        line.split('\t').forEach((value, j) => {
          const cell = matrix[row + i]?.[column + j];
          if (cell) next[cell.key] = value.trim();
        });
      });
      return next;
    });
  };

  const tidy = (key: string) => {
    const amount = parseAmount(texts[key] ?? '');
    if (amount.ok) setTexts((before) => ({ ...before, [key]: amountText(amount.minor) }));
  };

  const reset = () => {
    setFailure('');
    setTexts(Object.fromEntries([...baseline].map(([key, minor]) => [key, amountText(minor)])));
  };

  const submit = () => {
    const cells: PriceCell[] = [];
    const tierIds = new Set(tiers.map((tier) => tier.id));
    let firstInvalid: string | null = null;
    for (const row of matrix) {
      for (const cell of row) {
        if (!cell) continue;
        if (parsed.invalid.has(cell.key)) firstInvalid ??= cell.key;
        const minor = parsed.values.get(cell.key);
        if (minor !== undefined) cells.push({ tier_id: cell.tier.id, pax_type: cell.paxType, occupancy: cell.occupancy, price_minor: minor });
      }
    }
    if (firstInvalid) {
      setFailure(t('departures.prices.invalid', { count: parsed.invalid.size }));
      focusCell(firstInvalid);
      return;
    }
    setFailure('');
    save.mutate(cells, {
      onSuccess: () => {
        const saved = new Map(cells.filter((cell) => tierIds.has(cell.tier_id)).map((cell) => [cellKey(cell.tier_id, cell.pax_type, cell.occupancy), cell.price_minor]));
        setBaseline(saved);
        setTexts(Object.fromEntries([...saved].map(([key, minor]) => [key, amountText(minor)])));
        toast.success(t('departures.prices.saved'));
      },
      onError: (error) => setFailure(say(error)),
    });
  };

  if (tiers.length === 0) {
    return (
      <Card>
        <EmptyState
          icon="layers"
          title={t('departures.prices.no_tiers')}
          description={t('departures.prices.no_tiers_hint')}
          action={
            <Button icon="layers" onClick={() => onOpenTab('tiers')}>
              {t('departures.prices.go_tiers')}
            </Button>
          }
        />
      </Card>
    );
  }

  const columnLabel = (cell: CellRef): string => (cell.occupancy === 0 ? t(enumKey('pax_type', cell.paxType)) : t('departures.prices.room_of', { room: t(enumKey('occupancy', cell.occupancy)), count: cell.occupancy }));

  const renderCell = (cell: CellRef, row: number, column: number, flat: boolean) => {
    const label = columnLabel(cell);
    const text = texts[cell.key] ?? '';
    return (
      <td key={cell.key} className={flat ? 'departures-grid__cell departures-grid__cell--flat' : 'departures-grid__cell'} data-label={label} rowSpan={flat ? ROOM_LINES.length : undefined}>
        {editable ? (
          <input
            ref={(element) => {
              if (element) inputs.current.set(cell.key, element);
              else inputs.current.delete(cell.key);
            }}
            className={changed.has(cell.key) ? 'departures-grid__input departures-grid__input--changed' : 'departures-grid__input'}
            type="text"
            inputMode="decimal"
            dir="ltr"
            autoComplete="off"
            placeholder="—"
            value={text}
            aria-label={`${cell.tier.code} · ${cell.occupancy === 0 ? label : `${t(enumKey('pax_type', cell.paxType))} · ${label}`}`}
            aria-invalid={parsed.invalid.has(cell.key) ? true : undefined}
            onChange={(event) => setText(cell.key, event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            onBlur={() => tidy(cell.key)}
            onKeyDown={(event) => onKeyDown(event, row, column, cell.key)}
            onPaste={(event) => onPaste(event, row, column)}
          />
        ) : baseline.has(cell.key) ? (
          <Money minor={baseline.get(cell.key)} currency={departure.currency} />
        ) : (
          <span className="departures-grid__none">{t('departures.prices.not_sold')}</span>
        )}
      </td>
    );
  };

  return (
    <div className="bv-stack">
      <div className="departures-tab-head">
        <p className="departures-tab-head__text">{editable ? t('departures.prices.intro', { currency: departure.currency === 'MAD' ? 'DH' : departure.currency }) : t('departures.prices.intro_read', { currency: departure.currency === 'MAD' ? 'DH' : departure.currency })}</p>
      </div>

      {editable ? (
        <fieldset className="departures-fieldset">
          <legend>{t('departures.prices.columns')}</legend>
          <div className="departures-grid-tools">
            {[...OCCUPANCIES].reverse().map((occupancy) => (
              <Checkbox
                key={occupancy}
                checked={occupancies.includes(occupancy)}
                disabled={inUse(occupancy)}
                onChange={(show) => toggleOccupancy(occupancy, show)}
                label={t('departures.prices.room_of', { room: t(enumKey('occupancy', occupancy)), count: occupancy })}
              />
            ))}
          </div>
        </fieldset>
      ) : null}

      <div className="departures-grid-scroll">
        <table className="departures-grid">
          <caption className="bv-sr-only">{t('departures.prices.caption', { code: departure.code, currency: departure.currency })}</caption>
          <thead>
            <tr>
              <th scope="col">{t('departures.prices.tier')}</th>
              <th scope="col">{t('departures.prices.traveller')}</th>
              {occupancies.map((occupancy) => (
                <th scope="col" key={occupancy}>
                  {t('departures.prices.room_of', { room: t(enumKey('occupancy', occupancy)), count: occupancy })}
                </th>
              ))}
              {FLAT_TYPES.map((flat) => (
                <th scope="col" key={flat}>
                  {t(enumKey('pax_type', flat))}
                </th>
              ))}
            </tr>
          </thead>
          {tiers.map((tier, tierIndex) => {
            const sold = occupancies.some((occupancy) => parsed.values.has(cellKey(tier.id, 'adult', occupancy)));
            return (
              <tbody key={tier.id}>
                {ROOM_LINES.map((paxType, lineIndex) => {
                  const row = tierIndex * ROOM_LINES.length + lineIndex;
                  return (
                    <tr key={paxType}>
                      {lineIndex === 0 ? (
                        <th scope="rowgroup" rowSpan={ROOM_LINES.length} className="departures-grid__tier">
                          <span className="departures-grid__tier-code" dir="ltr">
                            {tier.code}
                          </span>
                          <span className="departures-grid__tier-name">{tier.name}</span>
                          {sold ? null : (
                            <StatusPill tone="warn" icon="warning">
                              {t('departures.prices.tier_not_sold')}
                            </StatusPill>
                          )}
                        </th>
                      ) : null}
                      <th scope="row" className="departures-grid__line">
                        {t(enumKey('pax_type', paxType))}
                      </th>
                      {(matrix[row] ?? []).map((cell, column) => (cell ? renderCell(cell, row, column, column >= occupancies.length) : null))}
                    </tr>
                  );
                })}
              </tbody>
            );
          })}
        </table>
      </div>

      {failure ? <Alert tone="danger">{failure}</Alert> : null}

      {editable ? (
        <div className="departures-grid-foot">
          <p className="departures-grid-foot__state" role="status">
            {dirty ? t('departures.prices.unsaved', { count: changed.size }) : t('departures.prices.all_saved')} {t('departures.prices.legend')}
          </p>
          <div className="bv-row">
            {dirty ? (
              <Button variant="ghost" icon="undo" onClick={reset} disabled={save.isPending}>
                {t('departures.prices.discard')}
              </Button>
            ) : null}
            <Button variant="primary" icon="save" onClick={submit} loading={save.isPending} disabled={!dirty}>
              {t('departures.prices.save')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
