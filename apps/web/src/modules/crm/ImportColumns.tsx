// Step 1 of an import: say what each column of the file holds. The program has already matched the titles it knows
// and those the agency taught it; what is decided here is remembered for the agency's next file.
import { useMemo, useState } from 'react';
import { Alert, Button, Card, Checkbox, Field, FormGrid, Input, Select, Table, enumKey, useToast, type Column } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { useSaveMapping, type ImportColumn, type ImportField, type PersonImport } from './importData';
import { columnLetter } from './importParts';

const OCCUPANCIES = [1, 2, 3, 4, 5, 6] as const;

export function ImportColumns({ imp, onDone }: { imp: PersonImport; onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const save = useSaveMapping(imp.id);
  const columns = useMemo(() => imp.columns ?? [], [imp.columns]);
  const sheets = imp.sheets ?? [];

  const [mapping, setMapping] = useState<Record<number, ImportField | ''>>(() => Object.fromEntries(columns.map((column) => [column.index, column.field ?? ''])));
  const [remember, setRemember] = useState(true);
  const [headerRow, setHeaderRow] = useState(String(imp.header_row));
  const [occupancy, setOccupancy] = useState<number>(imp.options.default_occupancy ?? 2);
  const [tier, setTier] = useState<string>(imp.options.default_tier_id ?? '');

  const chosen = new Set(Object.values(mapping).filter((field) => field !== ''));
  const named = (chosen.has('last_name') && chosen.has('first_name')) || chosen.has('full_name') || chosen.has('full_name_first');
  const titleOf = (column: ImportColumn) => (column.title === '' ? t('crm.import.column.untitled', { letter: columnLetter(column.index) }) : column.title);
  const wantedRow = Number(headerRow);
  const rowValid = Number.isInteger(wantedRow) && wantedRow >= 1;

  /** A change of sheet or of title line makes the server read the titles again; the columns then start afresh. */
  const reread = (patch: { sheet_name?: string; header_row?: number }) => save.mutate(patch, { onError: (error) => toast.error(error) });

  const submit = () => {
    const width = columns.reduce((max, column) => Math.max(max, column.index + 1), 0);
    const list: (ImportField | null)[] = Array.from({ length: width }, (_, index) => mapping[index] || null);
    save.mutate(
      {
        columns: list,
        remember,
        ...(imp.purpose === 'departure' ? { options: { default_occupancy: occupancy, default_tier_id: tier === '' ? null : tier } } : {}),
      },
      { onSuccess: onDone, onError: (error) => toast.error(error) },
    );
  };

  const table: Column<ImportColumn>[] = [
    {
      key: 'title',
      header: t('crm.import.column.title'),
      primary: true,
      render: (column) => (
        <span className="crm-import-column">
          <span className="crm-import-column__letter" dir="ltr">
            {columnLetter(column.index)}
          </span>
          <span dir="auto">{titleOf(column)}</span>
        </span>
      ),
    },
    {
      key: 'samples',
      header: t('crm.import.column.samples'),
      render: (column) =>
        column.samples.length === 0 ? (
          '—'
        ) : (
          <span className="crm-import-samples">
            {column.samples.map((sample, index) => (
              <span key={index} dir="auto" className="bv-truncate">
                {sample}
              </span>
            ))}
          </span>
        ),
    },
    {
      key: 'field',
      header: t('crm.import.column.field'),
      width: '18rem',
      render: (column) => (
        <Select<ImportField>
          aria-label={t('crm.import.column.field_of', { title: titleOf(column) })}
          value={mapping[column.index] ?? ''}
          onChange={(field) => setMapping((current) => ({ ...current, [column.index]: field }))}
          placeholder={t('crm.import.field.none')}
          disabled={save.isPending}
          options={imp.fields.map((field) => ({ value: field, label: t(`crm.import.field.${field}`), disabled: chosen.has(field) && mapping[column.index] !== field }))}
        />
      ),
    },
  ];

  return (
    <div className="bv-stack">
      <Card title={t('crm.import.columns.title')} subtitle={t('crm.import.columns.hint')}>
        <FormGrid columns={2}>
          {sheets.length > 1 ? (
            <Field label={t('crm.import.sheet')}>
              <Select
                value={imp.sheet_name}
                disabled={save.isPending}
                onChange={(name) => (name !== '' && name !== imp.sheet_name ? reread({ sheet_name: name }) : undefined)}
                options={sheets.map((sheet) => ({ value: sheet.name, label: t('crm.import.sheet_lines', { name: sheet.name, count: sheet.lines }) }))}
              />
            </Field>
          ) : null}
          <Field label={t('crm.import.header_row')} hint={t('crm.import.header_row_hint')} error={rowValid ? undefined : t('error.header_row_invalid')}>
            <div className="crm-inline">
              <Input value={headerRow} onValueChange={(text) => setHeaderRow(text.replace(/\D/g, '').slice(0, 5))} inputMode="numeric" dir="ltr" className="crm-import-row" />
              <Button icon="refresh" disabled={!rowValid || wantedRow === imp.header_row} loading={save.isPending && wantedRow !== imp.header_row} onClick={() => reread({ header_row: wantedRow })}>
                {t('crm.import.header_row_apply')}
              </Button>
            </div>
          </Field>
        </FormGrid>
      </Card>

      <Card padding="none">
        <Table caption={t('crm.import.columns.title')} columns={table} rows={columns} rowKey={(column) => column.index} empty={<p className="crm-import-empty">{t('crm.import.no_columns')}</p>} />
      </Card>

      {imp.purpose === 'departure' ? (
        <Card title={t('crm.import.options.title')}>
          <FormGrid columns={2}>
            <Field label={t('crm.import.options.occupancy')}>
              <Select<string> value={String(occupancy)} onChange={(value) => setOccupancy(value === '' ? 2 : Number(value))} options={OCCUPANCIES.map((beds) => ({ value: String(beds), label: t(enumKey('occupancy', String(beds))) }))} />
            </Field>
            {imp.departure && imp.departure.tiers.length > 0 ? (
              <Field label={t('crm.import.options.tier')}>
                <Select value={tier} onChange={setTier} placeholder={t('crm.import.options.tier_none')} options={imp.departure.tiers.map((item) => ({ value: item.id, label: item.name }))} />
              </Field>
            ) : null}
          </FormGrid>
        </Card>
      ) : null}

      {named ? null : <Alert tone="warn">{t('crm.import.problem.name_missing')}</Alert>}

      <div className="crm-import-actions">
        <Checkbox checked={remember} onChange={setRemember} label={t('crm.import.remember')} description={t('crm.import.remember_hint')} />
        <Button variant="primary" trailingIcon="arrow-end" disabled={!named || columns.length === 0} loading={save.isPending} onClick={submit}>
          {t('crm.import.continue')}
        </Button>
      </div>
    </div>
  );
}
