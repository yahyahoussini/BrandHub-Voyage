// A QR code drawn as one SVG path from the `qrcode` package's matrix (the same package and drawing as the back
// office's sign-in setup): no canvas and no image address, so it prints sharp and nothing leaves the browser.
import { useMemo } from 'react';
import QRCode from 'qrcode';

const QUIET_ZONE = 4;

export function QrCode({ value, label, size = 160, className }: { value: string; label: string; size?: number | string; className?: string }) {
  const drawing = useMemo(() => {
    try {
      const { modules } = QRCode.create(value, { errorCorrectionLevel: 'M' });
      let path = '';
      for (let row = 0; row < modules.size; row++) {
        for (let column = 0; column < modules.size; column++) {
          if (modules.data[row * modules.size + column]) path += `M${column + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`;
        }
      }
      return { path, side: modules.size + 2 * QUIET_ZONE };
    } catch {
      // Too long to encode: the address printed beside it still lets the person open the page.
      return null;
    }
  }, [value]);

  if (!drawing) return null;
  return (
    <svg className={className ?? 'pack-qr'} role="img" aria-label={label} viewBox={`0 0 ${drawing.side} ${drawing.side}`} width={size} height={size} shapeRendering="crispEdges">
      <rect width={drawing.side} height={drawing.side} fill="#fff" />
      <path d={drawing.path} fill="#000" />
    </svg>
  );
}
