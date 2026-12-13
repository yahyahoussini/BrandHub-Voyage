// Turning what the rooming server answers into sentences of the interface: violations, refusals, people.
import { ApiError, enumKey, errorText, type Lang, type Translate } from '@voyage/ui';
import type { Traveller, Violation } from './data';

/** The name to show: Arabic letters in the Arabic interface when the record has them, else the Latin name. */
export function personName(person: Pick<Traveller, 'name' | 'name_ar'>, lang: Lang): string {
  return lang === 'ar' && person.name_ar ? person.name_ar : person.name;
}

/** A list of names joined the way the language joins them. */
export function joinNames(names: readonly string[], lang: Lang): string {
  if (names.length === 0) return '';
  try {
    return new Intl.ListFormat(lang === 'ar' ? 'ar' : lang, { style: 'long', type: 'conjunction' }).format(names);
  } catch {
    return names.join(', ');
  }
}

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

/** One violation as a sentence, the people it concerns named from the board. */
export function violationText(violation: Violation, names: ReadonlyMap<string, string>, t: Translate, lang: Lang): string {
  const who = joinNames(
    violation.traveller_ids.map((id) => names.get(id) ?? '—'),
    lang,
  );
  const details = violation.details ?? {};
  const capacity = numberOf(details.capacity);
  const bought = numberOf(details.bought);
  const tag = typeof details.gender_tag === 'string' ? details.gender_tag : undefined;
  const key = violation.code === 'gender_tag' && tag === 'FAMILY' ? 'rooming.violation.gender_tag_family' : `rooming.violation.${violation.code}`;
  return t(key, {
    names: who,
    count: numberOf(details.free_beds) ?? numberOf(details.bed_users) ?? violation.traveller_ids.length,
    capacity: capacity ?? '',
    size: capacity !== undefined ? t(enumKey('occupancy', capacity)) : '',
    bought: bought !== undefined ? t(enumKey('occupancy', bought)) : '',
    used: numberOf(details.used) ?? '',
    held: numberOf(details.held) ?? '',
    tag: tag ? t(enumKey('room_gender_tag', tag)) : '',
  });
}

/**
 * The sentence for a failed rooming request. The module's own rule codes are worded under `rooming.rule.<code>`
 * (a twin of `error.<code>`, which another module may word for its own records); anything else as the kit words it.
 */
export function roomingErrorText(error: unknown, t: Translate, has: (key: string) => boolean): string {
  if (error instanceof ApiError && has(`rooming.rule.${error.code}`)) {
    const details = typeof error.details === 'object' && error.details !== null ? (error.details as Record<string, unknown>) : {};
    const vars: Record<string, string | number> = {};
    for (const [name, value] of Object.entries(details)) {
      if (typeof value === 'string' || typeof value === 'number') vars[name] = value;
    }
    if (typeof details.status === 'string') vars.status = t(enumKey('rooming_plan_status', details.status));
    return t(`rooming.rule.${error.code}`, vars);
  }
  return errorText(error, t);
}

/** The violations a refused placement names (422 with details.violations), when there are any. */
export function refusedViolations(error: unknown): { overridable: boolean; violations: Violation[] } | null {
  if (!(error instanceof ApiError) || error.status !== 422) return null;
  const details = error.details as { overridable?: unknown; violations?: unknown } | undefined;
  if (!details || !Array.isArray(details.violations)) return null;
  return { overridable: details.overridable === true, violations: details.violations as Violation[] };
}
