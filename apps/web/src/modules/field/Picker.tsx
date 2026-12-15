// Choosing travellers for a hand-over or a permit: by group, with "all", "none" and, when the caller says what each
// traveller already has, "those without it". Big rows, so it works with one thumb on a phone.
import type { ReactNode } from 'react';
import { Button, Checkbox } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import type { FieldTraveller } from './data';
import { arabicName, latinName } from './lib';

export interface PickerProps {
  travellers: FieldTraveller[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  /** Ids of travellers who already have what is being given: offered by "those without it" and shown with `note`. */
  done?: Set<string>;
  note?: (traveller: FieldTraveller) => ReactNode;
  disabled?: boolean;
}

export function TravellerPicker({ travellers, selected, onChange, done, note, disabled }: PickerProps) {
  const { t, lang } = useI18n();
  const groups = new Map<string, FieldTraveller[]>();
  for (const traveller of travellers) {
    const key = traveller.group_id ?? '';
    groups.set(key, [...(groups.get(key) ?? []), traveller]);
  }
  const set = (ids: string[], on: boolean) => {
    const next = new Set(selected);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    onChange(next);
  };

  return (
    <div className="field-picker">
      <div className="field-picker__bar">
        <span className="field-muted">{t('field.pick.count', { n: selected.size })}</span>
        <span className="field-actions">
          <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange(new Set(travellers.map((x) => x.id)))}>
            {t('field.pick.all')}
          </Button>
          {done ? (
            <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange(new Set(travellers.filter((x) => !done.has(x.id)).map((x) => x.id)))}>
              {t('field.pick.missing')}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange(new Set())}>
            {t('field.pick.none')}
          </Button>
        </span>
      </div>
      {[...groups.entries()].map(([groupId, members]) => {
        const all = members.every((m) => selected.has(m.id));
        const some = members.some((m) => selected.has(m.id));
        const first = members[0];
        const title = groupId === '' ? t('field.pick.group_none') : ((lang === 'ar' ? first?.group_name_ar : null) ?? first?.group_name ?? '');
        return (
          <fieldset key={groupId || 'none'} className="field-picker__group">
            {groups.size > 1 ? (
              <legend>
                <Checkbox checked={all} indeterminate={!all && some} disabled={disabled} onChange={(on) => set(members.map((m) => m.id), on)} label={title} />
              </legend>
            ) : null}
            <ul className="field-picker__list">
              {members.map((traveller) => (
                <li key={traveller.id}>
                  <Checkbox
                    checked={selected.has(traveller.id)}
                    disabled={disabled}
                    onChange={(on) => set([traveller.id], on)}
                    label={
                      <span className="field-name">
                        <span dir="ltr">{latinName(traveller)}</span>
                        {arabicName(traveller) ? (
                          <span dir="rtl" lang="ar" className="field-muted">
                            {arabicName(traveller)}
                          </span>
                        ) : null}
                      </span>
                    }
                    description={note ? note(traveller) : undefined}
                  />
                </li>
              ))}
            </ul>
          </fieldset>
        );
      })}
    </div>
  );
}
