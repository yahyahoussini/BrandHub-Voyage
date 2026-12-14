// Reads the two strip lines of a passport from a photo of its identity page and copies them into the form, where
// StripReading then shows what they say for the agent to confirm. Everything happens in this browser: the photo is not
// sent anywhere and not kept. The lines are copied only when all five check digits of line 2 match; the characters
// the reader hesitated on are listed so the agent compares them with the passport first.
import { useEffect, useRef, useState } from 'react';
import { Alert, FileButton, todayIso } from '@voyage/ui';
import { useI18n } from '../../core/i18n';
import { loadImage, picturePixels, type LoadedImage } from './photo-image';
import { grayFromRgba, readStripFromImage, STRIP_PHOTO_MIN_WIDTH, type StripDoubt } from './strip-photo';

/** Pictures are read at this width at most: enough for the strip's characters, and quick on an ordinary computer. */
export const STRIP_PHOTO_READ_WIDTH = 1600;
/** Larger files are refused before they are opened (a phone photo is usually 2 to 12 MB). */
export const STRIP_PHOTO_MAX_BYTES = 30 * 1024 * 1024;

type Outcome =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'read'; doubts: StripDoubt[] }
  | { kind: 'unsure' }
  | { kind: 'not_found' }
  | { kind: 'small' }
  | { kind: 'unreadable' }
  | { kind: 'too_large' };

export interface StripFromPhotoProps {
  /** Receives the two lines once they are read and every check digit matches. */
  onRead: (line1: string, line2: string) => void;
}

const nextPaint = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function StripFromPhoto({ onRead }: StripFromPhotoProps) {
  const { t } = useI18n();
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' });
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);

  const read = async (file: File) => {
    setOutcome({ kind: 'busy' });
    let image: LoadedImage;
    try {
      image = await loadImage(file);
    } catch {
      if (!left.current) setOutcome({ kind: 'unreadable' });
      return;
    }
    try {
      // Lets the button show that it is working before the reading takes the browser for a moment.
      await nextPaint();
      if (left.current) return;
      const pixels = picturePixels(image, STRIP_PHOTO_READ_WIDTH);
      if (pixels.width < STRIP_PHOTO_MIN_WIDTH) {
        setOutcome({ kind: 'small' });
        return;
      }
      const result = readStripFromImage(grayFromRgba(pixels.data, pixels.width, pixels.height), todayIso());
      if (left.current) return;
      if (result.status === 'read') {
        onRead(result.line1, result.line2);
        setOutcome({ kind: 'read', doubts: result.doubts });
      } else {
        setOutcome({ kind: result.status });
      }
    } catch {
      if (!left.current) setOutcome({ kind: 'unreadable' });
    } finally {
      image.release();
    }
  };

  return (
    <div className="crm-strip-photo">
      <div className="crm-inline">
        <FileButton
          size="sm"
          icon="camera"
          accept="image/*"
          maxBytes={STRIP_PHOTO_MAX_BYTES}
          onReject={() => setOutcome({ kind: 'too_large' })}
          loading={outcome.kind === 'busy'}
          onFile={(file) => void read(file)}
        >
          {t('crm.strip_photo.button')}
        </FileButton>
        <span className="crm-strip-photo__hint">{t('crm.strip_photo.hint')}</span>
      </div>
      {outcome.kind === 'read' ? (
        <Alert tone="ok" title={t('crm.strip_photo.read_title')}>
          <p>{t('crm.strip_photo.read_text')}</p>
          {outcome.doubts.length > 0 ? (
            <>
              <p>{t('crm.strip_photo.doubts')}</p>
              <ul className="crm-strip__failed">
                {outcome.doubts.map((doubt) => (
                  <li key={`${doubt.line}-${doubt.place}`}>{t('crm.strip_photo.doubt', { line: doubt.line, place: doubt.place, read: doubt.read, other: doubt.other })}</li>
                ))}
              </ul>
            </>
          ) : null}
          <p>{t('crm.strip_photo.name_note')}</p>
        </Alert>
      ) : null}
      {outcome.kind === 'unsure' ? <Alert tone="warn">{t('crm.strip_photo.unsure')}</Alert> : null}
      {outcome.kind === 'not_found' ? <Alert tone="warn">{t('crm.strip_photo.not_found')}</Alert> : null}
      {outcome.kind === 'small' ? <Alert tone="warn">{t('crm.strip_photo.small')}</Alert> : null}
      {outcome.kind === 'unreadable' ? <Alert tone="danger">{t('crm.strip_photo.unreadable')}</Alert> : null}
      {outcome.kind === 'too_large' ? <Alert tone="danger">{t('crm.strip_photo.too_large')}</Alert> : null}
    </div>
  );
}
