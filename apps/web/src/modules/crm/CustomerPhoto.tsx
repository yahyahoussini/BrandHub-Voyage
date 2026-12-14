// The traveller's identity photo: taken with the phone or picked from a file, cropped here to the format a visa asks
// for, and saved as the person's "photo" document, where the visa checklist and the badges find it. A background that
// does not look white is a warning, never a block: the agent sees the customer, the screen does not.
import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Alert, Button, Card, EmptyState, Field, FileButton, FormGrid, Modal, Select, formatDate, newIdempotencyKey, saveBlob, useConfirm, useDebounced, useToast } from '@voyage/ui';
import { useAuth } from '../../core/auth';
import { useI18n } from '../../core/i18n';
import { MAX_SCAN_BYTES, downloadAttachment, useAttachScan, useDeleteDocument, useSaveDocument, type PersonDetail, type PersonDocument } from './data';
import { personName } from './format';
import { blobUrl, cropPixels, loadImage, releaseUrl, renderCrop, type LoadedImage } from './photo-image';
import { MAX_ZOOM, PHOTO_FORMATS, cropBox, hasWhiteBackground, isTooSmall, photoFormat, type PhotoFormatId } from './photo-lib';

/** The person's photo: the main one, else the latest that has its picture. */
export function photoOf(person: PersonDetail): PersonDocument | null {
  const photos = person.documents.filter((document) => document.kind === 'photo');
  return photos.find((document) => document.is_primary && document.attachment_id) ?? photos.find((document) => document.attachment_id) ?? photos[0] ?? null;
}

export function CustomerPhoto({ person }: { person: PersonDetail }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const mayWrite = can('crm.write');
  const photo = photoOf(person);
  const remove = useDeleteDocument(person.id);
  const [picked, setPicked] = useState<File | null>(null);
  const [shown, setShown] = useState<{ url: string; blob: Blob } | null>(null);
  const [failed, setFailed] = useState(false);
  const attachmentId = photo?.attachment_id ?? null;

  // The picture itself is fetched with the session and shown from memory; the address dies with the card.
  useEffect(() => {
    setShown(null);
    setFailed(false);
    if (attachmentId === null) return undefined;
    let url: string | null = null;
    let left = false;
    downloadAttachment(attachmentId).then(
      ({ blob }) => {
        if (left) return;
        url = blobUrl(blob);
        setShown({ url, blob });
      },
      () => {
        if (!left) setFailed(true);
      },
    );
    return () => {
      left = true;
      if (url !== null) releaseUrl(url);
    };
  }, [attachmentId]);

  const drop = async () => {
    if (!photo) return;
    if (!(await confirm({ title: t('crm.photo.delete_title', { name: personName(person) }), message: t('crm.photo.delete_text'), confirmLabel: t('crm.photo.delete'), tone: 'danger', confirmIcon: 'delete' }))) return;
    remove.mutate(photo, { onSuccess: () => toast.success(t('crm.photo.deleted')), onError: (error) => toast.error(error) });
  };

  const pickers = mayWrite ? (
    <div className="crm-inline">
      <FileButton size="sm" icon="camera" accept="image/*" capture="environment" onFile={setPicked}>
        {t('crm.photo.take')}
      </FileButton>
      <FileButton size="sm" icon="upload" accept="image/jpeg,image/png,image/webp" onFile={setPicked}>
        {t(photo?.attachment_id ? 'crm.photo.replace' : 'crm.photo.choose')}
      </FileButton>
    </div>
  ) : undefined;

  return (
    <Card title={t('crm.photo.title')} subtitle={t('crm.photo.subtitle')} actions={pickers}>
      {attachmentId === null || !photo ? (
        <EmptyState compact icon="user" title={t('crm.photo.empty')} description={mayWrite ? t('crm.photo.empty_hint') : undefined} />
      ) : (
        <div className="crm-photo">
          <div className="crm-photo__frame">{shown ? <img src={shown.url} alt={t('crm.photo.alt', { name: personName(person) })} /> : failed ? <span className="bv-muted">{t('crm.photo.load_failed')}</span> : <span className="bv-muted">{t('common.loading')}</span>}</div>
          <div className="bv-stack">
            <span className="bv-muted">{t('crm.photo.saved_on', { date: formatDate(photo.updated_at, lang, 'short') })}</span>
            <div className="crm-inline">
              <Button size="sm" icon="download" disabled={!shown} onClick={() => shown && saveBlob(shown.blob, `photo-${person.last_name}-${person.first_name}.jpg`.replace(/\s+/g, '-'))}>
                {t('crm.photo.download')}
              </Button>
              {mayWrite ? (
                <Button size="sm" variant="ghost" icon="delete" loading={remove.isPending} onClick={() => void drop()}>
                  {t('crm.photo.delete')}
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      )}
      {picked ? <PhotoDialog person={person} photo={photo} file={picked} onClose={() => setPicked(null)} /> : null}
    </Card>
  );
}

function PhotoDialog({ person, photo, file, onClose }: { person: PersonDetail; photo: PersonDocument | null; file: File; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const formId = useId();
  const create = useSaveDocument(person.id, undefined);
  const attach = useAttachScan(person.id);
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [image, setImage] = useState<LoadedImage | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [formatId, setFormatId] = useState<PhotoFormatId>('id_35x45');
  const [zoom, setZoom] = useState(1);
  const [cx, setCx] = useState(0.5);
  const [cy, setCy] = useState(0.5);
  const [white, setWhite] = useState<boolean | null>(null);
  const [rendering, setRendering] = useState(false);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const format = photoFormat(formatId);
  const saving = rendering || create.isPending || attach.isPending;

  useEffect(() => {
    let loaded: LoadedImage | null = null;
    let left = false;
    loadImage(file).then(
      (ready) => {
        if (left) ready.release();
        else {
          loaded = ready;
          setImage(ready);
        }
      },
      () => {
        if (!left) setUnreadable(true);
      },
    );
    return () => {
      left = true;
      loaded?.release();
    };
  }, [file]);

  const box = useMemo(() => (image ? cropBox(image.width, image.height, format, zoom, cx, cy) : null), [image, format, zoom, cx, cy]);
  // The background is judged once the frame has stopped moving.
  const settled = useDebounced(box, 250);
  useEffect(() => {
    if (!image || !settled) return;
    const width = 60;
    const height = Math.max(1, Math.round((width * format.height) / format.width));
    try {
      setWhite(hasWhiteBackground(cropPixels(image, settled, width, height), width, height));
    } catch {
      // A browser that cannot read the canvas gives no verdict: no warning is better than a wrong one.
      setWhite(null);
    }
  }, [image, settled, format]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = { x: event.clientX, y: event.clientY, cx, cy };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (!from || !image || !box) return;
    const frame = event.currentTarget.getBoundingClientRect();
    if (frame.width === 0 || frame.height === 0) return;
    // Dragging the picture right shows what is on its left: the frame slides the other way.
    const freeX = image.width - box.width;
    const freeY = image.height - box.height;
    if (freeX > 0) setCx(Math.min(1, Math.max(0, from.cx - ((event.clientX - from.x) / frame.width) * (box.width / freeX))));
    if (freeY > 0) setCy(Math.min(1, Math.max(0, from.cy - ((event.clientY - from.y) / frame.height) * (box.height / freeY))));
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  const save = async () => {
    if (!image || !box) return;
    setRendering(true);
    let picture: File;
    try {
      const blob = await renderCrop(image, box, format);
      picture = new File([blob], `photo-${format.id}.jpg`, { type: 'image/jpeg' });
    } catch {
      toast.error(t('crm.photo.unreadable'));
      setRendering(false);
      return;
    }
    setRendering(false);
    if (picture.size > MAX_SCAN_BYTES) {
      toast.error(t('error.file_too_large'));
      return;
    }
    const done = () => {
      toast.success(t('crm.photo.saved'));
      onClose();
    };
    if (photo) {
      attach.mutate({ document: photo, file: picture }, { onSuccess: done, onError: (error) => toast.error(error) });
      return;
    }
    create.mutate(
      { input: { kind: 'photo', number: null, issuing_country: null, issued_on: null, expires_on: null, is_primary: true, notes: null }, file: picture, idempotencyKey },
      {
        // The document exists even when its picture was refused: the next try goes to that document.
        onSuccess: ({ scanError }) => (scanError ? toast.error(scanError) : done()),
        onError: (error) => toast.error(error),
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      dismissable={!saving}
      title={t('crm.photo.dialog_title', { name: personName(person) })}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" icon="save" loading={saving} disabled={!image}>
            {t('crm.photo.save')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="bv-stack"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {unreadable ? <Alert tone="danger">{t('crm.photo.unreadable')}</Alert> : null}
        {image && box ? (
          <div className="crm-photo-crop">
            <div
              className="crm-photo-crop__frame"
              style={{ aspectRatio: `${format.width} / ${format.height}` }}
              role="img"
              aria-label={t('crm.photo.preview')}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            >
              <img
                src={image.url}
                alt=""
                draggable={false}
                style={{ width: `${(image.width / box.width) * 100}%`, insetInlineStart: 'auto', left: `${(-box.x / box.width) * 100}%`, top: `${(-box.y / box.height) * 100}%` }}
              />
            </div>
            <div className="bv-stack">
              <p className="bv-muted">{t('crm.photo.frame_hint')}</p>
              <FormGrid columns={1}>
                <Field label={t('crm.photo.format')} hint={t('crm.photo.format_hint')}>
                  <Select<PhotoFormatId> value={formatId} onChange={(next) => next !== '' && setFormatId(next)} options={PHOTO_FORMATS.map((option) => ({ value: option.id, label: t(`crm.photo.format.${option.id}`) }))} />
                </Field>
                <Field label={t('crm.photo.zoom')} htmlFor={`${formId}-zoom`}>
                  <input id={`${formId}-zoom`} className="crm-range" type="range" min={1} max={MAX_ZOOM} step={0.05} value={zoom} onChange={(event) => setZoom(Number(event.target.value))} />
                </Field>
                <Field label={t('crm.photo.move_x')} htmlFor={`${formId}-cx`}>
                  <input id={`${formId}-cx`} className="crm-range" type="range" min={0} max={1} step={0.01} value={cx} onChange={(event) => setCx(Number(event.target.value))} />
                </Field>
                <Field label={t('crm.photo.move_y')} htmlFor={`${formId}-cy`}>
                  <input id={`${formId}-cy`} className="crm-range" type="range" min={0} max={1} step={0.01} value={cy} onChange={(event) => setCy(Number(event.target.value))} />
                </Field>
              </FormGrid>
              <div aria-live="polite" className="bv-stack">
                {white === false ? <Alert tone="warn">{t('crm.photo.background_warning')}</Alert> : null}
                {isTooSmall(box, format) ? <Alert tone="warn">{t('crm.photo.small_warning')}</Alert> : null}
              </div>
            </div>
          </div>
        ) : unreadable ? null : (
          <p className="bv-muted">{t('common.loading')}</p>
        )}
      </form>
    </Modal>
  );
}
