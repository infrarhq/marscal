import { create } from "qrcode";
import { useMemo } from "react";

/**
 * A QR code drawn as SVG from the module matrix, so colours come from CSS
 * tokens (see `.qr` in security.css). Four modules of quiet zone on each side.
 */
export function QrCode({
  value,
  size = 176,
  label,
}: {
  value: string;
  size?: number;
  label: string;
}) {
  const { path, extent } = useMemo(() => {
    const { modules } = create(value, { errorCorrectionLevel: "M" });
    const quiet = 4;
    let d = "";
    for (let y = 0; y < modules.size; y++) {
      for (let x = 0; x < modules.size; x++) {
        if (modules.get(y, x)) d += `M${x + quiet} ${y + quiet}h1v1h-1z`;
      }
    }
    return { path: d, extent: modules.size + quiet * 2 };
  }, [value]);

  return (
    <svg
      className="qr"
      width={size}
      height={size}
      viewBox={`0 0 ${extent} ${extent}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label}
    >
      <path d={path} />
    </svg>
  );
}
