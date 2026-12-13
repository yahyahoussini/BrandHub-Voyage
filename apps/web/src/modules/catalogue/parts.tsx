// Pieces the catalogue pages share: the "in use / archived" filter and pill, the supplier chooser, and the menu
// that edits, archives, restores or deletes a record after asking.
import { useCallback } from 'react';
import type { SupplierKind } from '@voyage/shared';
import { AsyncSelect, Menu, Select, StatusPill, enumKey, useConfirm, useToast } from '@voyage/ui';
import { saveBlob } from '../../core/api';
import { useI18n } from '../../core/i18n';
import { RECORD_STATES, downloadFile, loadActiveSuppliers, loadAnySupplier, useSupplier, type RecordState, type RemoveResult } from './data';
import { useSay } from './lib';

/** The filter every list of records with an archive carries. */
export function StateSelect({ value, onChange }: { value: RecordState; onChange: (state: RecordState) => void }) {
  const { t } = useI18n();
  return (
    <Select<RecordState>
      value={value}
      onChange={(state) => onChange(state === '' ? 'active' : state)}
      options={RECORD_STATES.map((state) => ({ value: state, label: t(`catalogue.state.${state}`) }))}
      aria-label={t('catalogue.state')}
    />
  );
}

export function ArchivedPill() {
  const { t } = useI18n();
  return (
    <StatusPill tone="neutral" icon="archive">
      {t('common.archived')}
    </StatusPill>
  );
}

/** A supplier as a form knows it: its id and name always, the rest once it was picked from the list. */
export interface SupplierChoice {
  id: string;
  name: string;
  kind?: SupplierKind;
  city?: string | null;
  is_active?: boolean;
  default_currency?: string;
}

export interface SupplierPickerProps {
  value: SupplierChoice | null;
  onChange: (supplier: SupplierChoice | null) => void;
  /** 'active': suppliers that may take new links (forms). 'any': archived ones too (filters). */
  scope?: 'active' | 'any';
  invalid?: boolean;
  disabled?: boolean;
  placeholder?: string;
  'aria-label'?: string;
}

export function SupplierPicker({ value, onChange, scope = 'active', invalid, disabled, placeholder, 'aria-label': ariaLabel }: SupplierPickerProps) {
  const { t } = useI18n();
  return (
    <AsyncSelect<SupplierChoice>
      value={value}
      onChange={onChange}
      load={scope === 'active' ? loadActiveSuppliers : loadAnySupplier}
      getKey={(option) => option.id}
      getLabel={(option) => option.name}
      renderOption={(option) => (
        <span className="catalogue-option">
          <span>{option.name}</span>
          <span className="bv-muted">{[option.kind ? t(enumKey('supplier_kind', option.kind)) : null, option.city, option.is_active === false ? t('common.archived') : null].filter(Boolean).join(' · ')}</span>
        </span>
      )}
      leadingIcon="supplier"
      invalid={invalid}
      disabled={disabled}
      placeholder={placeholder ?? t('catalogue.supplier.search')}
      aria-label={ariaLabel}
    />
  );
}

/** The "supplier" filter of a list. The address only carries the id: the name is read from the supplier itself. */
export function SupplierFilter({ supplierId, onChange }: { supplierId: string; onChange: (supplierId: string) => void }) {
  const { t } = useI18n();
  const chosen = useSupplier(supplierId === '' ? undefined : supplierId);
  return (
    <SupplierPicker
      scope="any"
      value={supplierId === '' ? null : { id: supplierId, name: chosen.data?.name ?? '…' }}
      onChange={(supplier) => onChange(supplier?.id ?? '')}
      placeholder={t('catalogue.filter.all_suppliers')}
      aria-label={t('catalogue.supplier.one')}
    />
  );
}

interface Mutation<TResult> {
  mutate: (id: string, options: { onSuccess: (result: TResult) => void; onError: (error: unknown) => void }) => void;
  isPending: boolean;
}

export interface RecordMenuProps {
  /** Which words to use: catalogue.<what>.archive_title, .archive_message, .delete_title, .delete_message. */
  what: 'supplier' | 'hotel' | 'service';
  record: { id: string; name: string; is_active: boolean };
  writes: { archive: Mutation<unknown>; restore: Mutation<unknown>; remove: Mutation<RemoveResult> };
  onEdit?: () => void;
  /** Called once the record is really gone (not when the server archived it instead). */
  onDeleted?: () => void;
  /** true on a page header: the button shows its label. */
  labelled?: boolean;
}

/** Edit, archive or restore, delete. Archiving and deleting ask first; a record still in use is archived by the server instead of deleted, and the user is told. */
export function RecordMenu({ what, record, writes, onEdit, onDeleted, labelled = false }: RecordMenuProps) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const toast = useToast();
  const say = useSay();
  const fail = (error: unknown) => {
    toast.error(say(error));
  };
  const name = record.name;

  const archive = async () => {
    const yes = await confirm({ title: t(`catalogue.${what}.archive_title`, { name }), message: t(`catalogue.${what}.archive_message`), confirmLabel: t('catalogue.archive'), confirmIcon: 'archive' });
    if (yes) writes.archive.mutate(record.id, { onSuccess: () => toast.success(t('catalogue.archived_done', { name })), onError: fail });
  };
  const restore = () => writes.restore.mutate(record.id, { onSuccess: () => toast.success(t('catalogue.restored_done', { name })), onError: fail });
  const remove = async () => {
    const yes = await confirm({ title: t(`catalogue.${what}.delete_title`, { name }), message: t('catalogue.delete_message'), confirmLabel: t('common.delete'), confirmIcon: 'delete', tone: 'danger' });
    if (!yes) return;
    writes.remove.mutate(record.id, {
      onSuccess: (result) => {
        if (result.deleted) {
          toast.success(t('catalogue.deleted_done', { name }));
          onDeleted?.();
        } else {
          toast.info(t('catalogue.archived_instead', { name }));
        }
      },
      onError: fail,
    });
  };

  return (
    <Menu
      label={labelled ? t('common.actions') : t('catalogue.actions_for', { name })}
      iconOnly={!labelled}
      variant={labelled ? 'secondary' : 'ghost'}
      size={labelled ? 'md' : 'sm'}
      disabled={writes.archive.isPending || writes.restore.isPending || writes.remove.isPending}
      items={[
        { id: 'edit', label: t('common.edit'), icon: 'edit', onSelect: onEdit, hidden: onEdit === undefined },
        { id: 'archive', label: t('catalogue.archive'), icon: 'archive', onSelect: () => void archive(), hidden: !record.is_active },
        { id: 'restore', label: t('catalogue.restore'), icon: 'undo', onSelect: restore, hidden: record.is_active },
        { type: 'separator' },
        { id: 'delete', label: t('common.delete'), icon: 'delete', tone: 'danger', onSelect: () => void remove() },
      ]}
    />
  );
}

/** Fetches a stored file and hands it to the browser's "save" flow; a failure is said in a toast. */
export function useDownloadFile(): (attachmentId: string, fallbackName: string) => void {
  const toast = useToast();
  const say = useSay();
  return useCallback(
    (attachmentId: string, fallbackName: string) => {
      downloadFile(attachmentId)
        .then((file) => saveBlob(file.blob, file.filename ?? fallbackName))
        .catch((error: unknown) => {
          toast.error(say(error));
        });
    },
    [toast, say],
  );
}
