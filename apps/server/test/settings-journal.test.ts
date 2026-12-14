// The journal screen shows a label for every action. This file reads the server's own source and holds the table of
// labels to it: an action written without a label fails here, and so does a label no code writes any more.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { actionCatalogue, actionLabel } from '../src/modules/settings/audit-labels';

const SRC = fileURLToPath(new URL('../src', import.meta.url));

/** BrandHub's back office keeps a journal of its own (platform_audit_log): its ctx.audit lines are not an agency's. */
const isBackOffice = (file: string) => file.startsWith('modules/console/') || file === 'core/console.ts';

/**
 * Actions put together at run time (`departure.${verb}`, a variable): each file that does so, with every action it
 * can write. A new place that builds an action must be listed here, with its actions labelled.
 */
const BUILT_AT_RUN_TIME: Record<string, string[]> = {
  'modules/commissions/sync.ts': ['commission_entry.recomputed', 'commission_entry.reopened', 'commission_entry.earned', 'commission_entry.pending'],
  'modules/departures/status.ts': ['departure.opened', 'departure.reopened', 'departure.closed', 'departure.departed', 'departure.completed', 'departure.cancelled'],
  'modules/money/cash.ts': ['cash_session.float_in', 'cash_session.float_out'],
  'modules/money/instruments.ts': ['payment.instrument_cleared', 'payment.instrument_bounced', 'payment.instrument_returned'],
  'modules/quality/feedback.ts': ['review.published', 'review.hidden'],
};

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, found);
    else if (entry.name.endsWith('.ts')) found.push(full);
  }
  return found;
}

const ACTION = /'([a-z_]+\.[a-z0-9_]+)'/g;

interface Scan {
  /** action → the files that write it */
  written: Map<string, Set<string>>;
  /** files where an audit() call names no action in its first argument */
  builders: Set<string>;
}

function scan(): Scan {
  const written = new Map<string, Set<string>>();
  const builders = new Set<string>();
  const note = (action: string, file: string) => {
    if (!written.has(action)) written.set(action, new Set());
    written.get(action)?.add(file);
  };

  for (const full of sourceFiles(SRC)) {
    const file = path.relative(SRC, full).split(path.sep).join('/');
    const text = fs.readFileSync(full, 'utf8');

    // What the back office tells an agency it did, in the agency's own journal.
    for (const told of text.matchAll(/agencyJournal\(\s*[^,]+,\s*[^,]+,\s*'([a-z_]+\.[a-z0-9_]+)'/g)) note(told[1] as string, file);
    // Lines inserted directly, with the action written in the statement (the sign-in).
    for (const direct of text.matchAll(/INSERT INTO audit_log[^`]*?VALUES \([^`]*?'([a-z_]+\.[a-z0-9_]+)'/g)) note(direct[1] as string, file);

    if (isBackOffice(file)) continue;
    for (const call of text.matchAll(/\baudit\(\s*([^,]+?),/gs)) {
      const first = (call[1] as string).trim();
      // The declaration of audit() itself: "audit(action: string, …".
      if (/^\w+: string$/.test(first)) continue;
      const named = [...first.matchAll(ACTION)].map((m) => m[1] as string);
      if (named.length === 0) builders.add(file);
      for (const action of named) note(action, file);
    }
  }
  for (const [file, actions] of Object.entries(BUILT_AT_RUN_TIME)) for (const action of actions) note(action, file);
  return { written, builders };
}

describe('settings: journal action labels', () => {
  const { written, builders } = scan();
  const labelled = actionCatalogue();

  it('finds the actions in the source at all', () => {
    // A guard on the scan itself: if the way audit() is called changes, the checks below must not pass on nothing.
    expect(written.size).toBeGreaterThan(200);
    expect(written.has('booking.confirmed')).toBe(true);
    expect(written.has('auth.login')).toBe(true);
    expect(written.has('platform.account_suspended')).toBe(true);
    expect(written.has('hotel.restored')).toBe(true);
    // The back office's own journal is not an agency's.
    expect(written.has('plan.created')).toBe(false);
    expect(written.has('admin.created')).toBe(false);
  });

  it('knows every place that builds an action at run time', () => {
    expect([...builders].sort()).toEqual(Object.keys(BUILT_AT_RUN_TIME).sort());
  });

  it('has a label for every action the server writes', () => {
    const missing = [...written.keys()].filter((action) => actionLabel(action) === null).sort();
    expect(missing).toEqual([]);
  });

  it('keeps no label for an action nothing writes', () => {
    const dead = labelled.map((item) => item.action).filter((action) => !written.has(action));
    expect(dead).toEqual([]);
  });

  it('labels each action in the three languages, and no two actions alike', () => {
    for (const language of ['fr', 'ar', 'en'] as const) {
      const seen = new Map<string, string>();
      for (const { action, label } of labelled) {
        const text = label[language];
        expect(text.trim().length, `${action} (${language})`).toBeGreaterThan(2);
        expect(seen.get(text), `${action} and ${seen.get(text)} read the same in ${language}`).toBeUndefined();
        seen.set(text, action);
      }
    }
    // Arabic labels are written in Arabic, the others are not.
    for (const { action, label } of labelled) {
      expect(/[؀-ۿ]/.test(label.ar), action).toBe(true);
      expect(/[؀-ۿ]/.test(label.fr + label.en), action).toBe(false);
    }
  });
});
