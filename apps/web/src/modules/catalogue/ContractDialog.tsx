// The form that creates or changes a contract with a supplier, with exactly the fields the contracts handler takes.
// Its scan is a file of the files module, kept on the supplier (contracts take no attachments of their own) and
// named by the contract's attachment_id.
import { useState, type FormEvent } from 'react';
import { SUPPLIER_CONTRACT_KINDS, type SupplierContractKind } from '@voyage/shared';
import { Alert, Button, DateInput, Field, FileButton, FormGrid, Input, Modal, MoneyInput, Select, Textarea, enumKey, useConfirm, useToast } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { CONTRACT_STATUSES, MAX_FILE_BYTES, NEXT_CONTRACT_STATUS, deleteFile, uploadSupplierFile, useContractWrites, useSupplierFiles, type ContractInput, type ContractRow, type ContractStatus } from './data';
import { currencyOptions, fieldErrorsOf, fileSizeText, orNull, useSay } from './lib';
import { SupplierPicker, useDownloadFile, type SupplierChoice } from './parts';

export interface ContractDialogProps {
  /** The contract to change; null to create one. */
  contract: ContractRow | null;
  /** The supplier of the contract, or the one a new contract is for; null lets the user choose. */
  supplier: SupplierChoice | null;
  onClose: () => void;
}

export function ContractDialog({ contract, supplier: givenSupplier, onClose }: ContractDialogProps) {
  const { t, lang } = useI18n();
  const { agency } = useAuth();
  const toast = useToast();
  const say = useSay();
  const download = useDownloadFile();
  const confirm = useConfirm();
  const { save, remove } = useContractWrites();
  const [supplier, setSupplier] = useState<SupplierChoice | null>(givenSupplier);
  const [kind, setKind] = useState<SupplierContractKind | ''>(contract?.kind ?? '');
  const [reference, setReference] = useState(contract?.reference ?? '');
  const [season, setSeason] = useState(contract?.season_label ?? '');
  const [startsOn, setStartsOn] = useState(contract?.starts_on ?? '');
  const [endsOn, setEndsOn] = useState(contract?.ends_on ?? '');
  const [releaseDate, setReleaseDate] = useState(contract?.release_date ?? '');
  const [currency, setCurrency] = useState(contract?.currency ?? givenSupplier?.default_currency ?? agency.default_currency);
  const [total, setTotal] = useState<number | null>(contract?.total_minor ?? null);
  const [deposit, setDeposit] = useState<number | null>(contract?.deposit_minor ?? null);
  const [badAmounts, setBadAmounts] = useState<{ total: boolean; deposit: boolean }>({ total: false, deposit: false });
  const [status, setStatus] = useState<ContractStatus>(contract?.status ?? 'draft');
  const [terms, setTerms] = useState(contract?.terms ?? '');
  const [notes, setNotes] = useState(contract?.notes ?? '');
  const [attachmentId, setAttachmentId] = useState<string | null>(contract?.attachment_id ?? null);
  const [newFile, setNewFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const files = useSupplierFiles(supplier?.id, attachmentId !== null);
  const attached = attachmentId === null ? undefined : files.data?.find((file) => file.id === attachmentId);
  const busy = uploading || save.isPending || remove.isPending;
  const statuses: ContractStatus[] = contract ? [contract.status, ...NEXT_CONTRACT_STATUS[contract.status]] : [...CONTRACT_STATUSES];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!supplier) found.supplier_id = t('common.field.required');
    if (kind === '') found.kind = t('common.field.required');
    if (startsOn !== '' && endsOn !== '' && endsOn < startsOn) found.ends_on = t('catalogue.rule.bad_dates');
    if (badAmounts.total) found.total_minor = t('common.field.invalid_amount');
    if (badAmounts.deposit) found.deposit_minor = t('common.field.invalid_amount');
    else if (total !== null && deposit !== null && deposit > total) found.deposit_minor = t('error.deposit_over_total');
    if (kind === 'nusuk_agent') {
      if (supplier?.kind !== undefined && supplier.kind !== 'saudi_umrah_company') found.kind = t('error.nusuk_needs_saudi_company');
      else if (status === 'active' && (startsOn === '' || endsOn === '')) found[startsOn === '' ? 'starts_on' : 'ends_on'] = t('error.nusuk_needs_dates');
    }
    setErrors(found);
    if (!supplier || kind === '' || Object.keys(found).length > 0) return;
    setFailure('');

    // The new scan is stored first: the contract can only name a file that exists.
    let fileId = attachmentId;
    let uploadedId: string | null = null;
    if (newFile) {
      setUploading(true);
      try {
        uploadedId = (await uploadSupplierFile(supplier.id, newFile, 'contract')).id;
        fileId = uploadedId;
      } catch (error) {
        setFileError(say(error));
        return;
      } finally {
        setUploading(false);
      }
    }

    const whole: ContractInput = {
      kind,
      reference: orNull(reference),
      season_label: orNull(season),
      starts_on: startsOn === '' ? null : startsOn,
      ends_on: endsOn === '' ? null : endsOn,
      currency,
      total_minor: total,
      deposit_minor: deposit,
      release_date: releaseDate === '' ? null : releaseDate,
      status,
      terms: orNull(terms),
      attachment_id: fileId,
      notes: orNull(notes),
    };
    let input: Partial<ContractInput> = { supplier_id: supplier.id, ...whole };
    if (contract) {
      // A change sends only what changed (and never the supplier: a contract does not change hands).
      const before: Partial<Record<keyof ContractInput, unknown>> = contract;
      input = Object.fromEntries(Object.entries(whole).filter(([key, value]) => value !== (before[key as keyof ContractInput] ?? null)));
      if (Object.keys(input).length === 0) {
        onClose();
        return;
      }
    }
    save.mutate(
      { id: contract?.id, input },
      {
        onSuccess: () => {
          toast.success(contract ? t('common.saved') : t('catalogue.contract.created'));
          onClose();
        },
        onError: (error) => {
          // The contract was refused: the scan just stored for it would hang on the supplier for nothing.
          if (uploadedId) void deleteFile(uploadedId).catch(() => undefined);
          const fields = fieldErrorsOf(error);
          if (Object.keys(fields).length > 0) setErrors(fields);
          setFailure(say(error));
        },
      },
    );
  };

  const removeContract = async () => {
    if (!contract) return;
    const yes = await confirm({ title: t('catalogue.contract.delete_title'), message: t('catalogue.contract.delete_message'), confirmLabel: t('common.delete'), confirmIcon: 'delete', tone: 'danger' });
    if (!yes) return;
    setFailure('');
    remove.mutate(contract.id, {
      onSuccess: () => {
        toast.success(t('catalogue.contract.deleted'));
        onClose();
      },
      onError: (error) => setFailure(say(error)),
    });
  };

  const title = contract ? t('catalogue.contract.edit') : t('catalogue.contract.new');
  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!busy}
      size="lg"
      title={title}
      footer={
        <>
          {contract ? (
            <Button variant="danger" icon="delete" onClick={() => void removeContract()} disabled={busy} loading={remove.isPending}>
              {t('common.delete')}
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form="catalogue-contract" icon="save" loading={busy}>
            {contract ? t('common.save') : t('catalogue.contract.create')}
          </Button>
        </>
      }
    >
      <form id="catalogue-contract" className="bv-stack" onSubmit={(event) => void submit(event)} noValidate aria-label={title}>
        <FormGrid columns={2}>
          <Field label={t('catalogue.supplier.one')} error={errors.supplier_id} hint={contract ? t('catalogue.contract.supplier_fixed') : undefined} required span="full">
            {contract || givenSupplier ? (
              <Input value={supplier?.name ?? ''} readOnly />
            ) : (
              <SupplierPicker
                value={supplier}
                onChange={(chosen) => {
                  setSupplier(chosen);
                  if (chosen?.default_currency) setCurrency(chosen.default_currency);
                }}
                invalid={Boolean(errors.supplier_id)}
              />
            )}
          </Field>
          <Field label={t('common.type')} hint={kind === 'nusuk_agent' ? t('catalogue.contract.nusuk_hint') : undefined} error={errors.kind} required>
            <Select<SupplierContractKind>
              value={kind}
              onChange={setKind}
              placeholder={t('catalogue.choose')}
              options={SUPPLIER_CONTRACT_KINDS.map((value) => ({ value, label: t(enumKey('supplier_contract_kind', value)) }))}
            />
          </Field>
          <Field label={t('common.status')} hint={contract?.status === 'terminated' ? t('catalogue.contract.terminated_hint') : undefined} error={errors.status}>
            <Select<ContractStatus>
              value={status}
              onChange={(next) => setStatus(next === '' ? status : next)}
              options={statuses.map((value) => ({ value, label: t(`catalogue.contract_status.${value}`) }))}
              disabled={statuses.length === 1}
            />
          </Field>
          <Field label={t('common.reference')} error={errors.reference}>
            <Input value={reference} onValueChange={setReference} maxLength={2000} dir="ltr" />
          </Field>
          <Field label={t('catalogue.contract.season')} hint={t('catalogue.contract.season_hint')} error={errors.season_label}>
            <Input value={season} onValueChange={setSeason} maxLength={2000} />
          </Field>
        </FormGrid>

        <FormGrid columns={3}>
          <Field label={t('catalogue.contract.starts_on')} error={errors.starts_on}>
            <DateInput value={startsOn} onChange={setStartsOn} max={endsOn || undefined} />
          </Field>
          <Field label={t('catalogue.contract.ends_on')} error={errors.ends_on}>
            <DateInput value={endsOn} onChange={setEndsOn} min={startsOn || undefined} />
          </Field>
          <Field label={t('catalogue.contract.release_date')} hint={t('catalogue.contract.release_hint')} error={errors.release_date}>
            <DateInput value={releaseDate} onChange={setReleaseDate} />
          </Field>
          <Field label={t('common.currency')} error={errors.currency}>
            <Select value={currency} onChange={(code) => setCurrency(code === '' ? currency : code)} options={currencyOptions(contract?.currency, givenSupplier?.default_currency, currency)} />
          </Field>
          <Field label={t('catalogue.contract.total')} error={errors.total_minor}>
            <MoneyInput value={total} onChange={setTotal} currency={currency} onValidityChange={(invalid) => setBadAmounts((before) => ({ ...before, total: invalid }))} />
          </Field>
          <Field label={t('common.deposit')} error={errors.deposit_minor}>
            <MoneyInput value={deposit} onChange={setDeposit} currency={currency} onValidityChange={(invalid) => setBadAmounts((before) => ({ ...before, deposit: invalid }))} />
          </Field>
        </FormGrid>

        <Field label={t('catalogue.contract.terms')} hint={t('catalogue.contract.terms_hint')} error={errors.terms}>
          <Textarea value={terms} onValueChange={setTerms} maxLength={10_000} rows={5} />
        </Field>
        <Field label={t('common.notes')} error={errors.notes}>
          <Textarea value={notes} onValueChange={setNotes} maxLength={2000} rows={2} />
        </Field>

        <Field label={t('catalogue.contract.file')} hint={t('catalogue.files.accepted')} error={fileError || errors.attachment_id} group>
          <div className="catalogue-file">
            {newFile ? (
              <span className="catalogue-file__name">
                {newFile.name} <span className="bv-muted">· {fileSizeText(newFile.size, lang, t)}</span>
              </span>
            ) : attachmentId ? (
              <span className="catalogue-file__name">{attached?.file_name ?? t('catalogue.contract.file_attached')}</span>
            ) : (
              <span className="bv-muted">{t('catalogue.contract.no_file')}</span>
            )}
            <span className="catalogue-file__actions">
              {attachmentId && !newFile ? (
                <Button size="sm" variant="secondary" icon="download" onClick={() => download(attachmentId, attached?.file_name ?? 'contract')}>
                  {t('common.download')}
                </Button>
              ) : null}
              <FileButton
                size="sm"
                maxBytes={MAX_FILE_BYTES}
                disabled={!supplier || busy}
                onFile={(file) => {
                  setNewFile(file);
                  setFileError('');
                }}
                onReject={() => setFileError(t('error.file_too_large'))}
              >
                {attachmentId || newFile ? t('catalogue.contract.replace_file') : t('catalogue.contract.attach_file')}
              </FileButton>
              {attachmentId || newFile ? (
                <Button
                  size="sm"
                  variant="ghost"
                  icon="delete"
                  onClick={() => {
                    if (newFile) setNewFile(null);
                    else setAttachmentId(null);
                    setFileError('');
                  }}
                >
                  {t('catalogue.contract.detach_file')}
                </Button>
              ) : null}
            </span>
          </div>
        </Field>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
      </form>
    </Modal>
  );
}
