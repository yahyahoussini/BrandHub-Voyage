import { useRef, type ReactNode } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { Button, type ButtonSize, type ButtonVariant } from './Button';
import type { IconName } from './Icon';

export interface FileButtonProps {
  /** Receives each file picked (one call per file when `multiple`). */
  onFile: (file: File) => void;
  /** What the picker offers: 'application/pdf,image/*'. Default: PDF and images, the types the server's uploads accept. */
  accept?: string;
  multiple?: boolean;
  /** Files larger than this many bytes are not handed over; onReject is called instead. */
  maxBytes?: number;
  onReject?: (file: File, reason: 'too_large') => void;
  /** On phones, open the camera directly (scan a passport). */
  capture?: 'environment' | 'user';
  /** The button's text. Default "Choisir un fichier". */
  children?: ReactNode;
  icon?: IconName;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  disabled?: boolean;
  className?: string;
}

/** A button that opens the device's file picker and hands the chosen file to a callback (then api.upload(path, file)). */
export function FileButton({
  onFile,
  accept = 'application/pdf,image/jpeg,image/png,image/webp',
  multiple = false,
  maxBytes,
  onReject,
  capture,
  children,
  icon = 'attach',
  variant = 'secondary',
  size = 'md',
  loading = false,
  disabled = false,
  className,
}: FileButtonProps) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        hidden
        tabIndex={-1}
        accept={accept}
        multiple={multiple}
        capture={capture}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          // Emptied so that picking the same file again fires a change.
          event.target.value = '';
          for (const file of files) {
            if (maxBytes !== undefined && file.size > maxBytes) onReject?.(file, 'too_large');
            else onFile(file);
          }
        }}
      />
      <Button icon={icon} variant={variant} size={size} loading={loading} disabled={disabled} className={className} onClick={() => inputRef.current?.click()}>
        {children ?? t('common.choose_file')}
      </Button>
    </>
  );
}
