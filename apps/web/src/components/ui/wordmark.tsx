/** Approved Figma artwork. `size` is the symbol's visual height in pixels. */
export function Wordmark({ size = 22 }: { size?: number }) {
  const nameHeight = Math.round(size * 0.62);
  return (
    <span
      className="wordmark"
      role="img"
      aria-label="Marscal"
      style={{ gap: Math.round(size * 0.45) }}
    >
      <img
        className="wordmark-symbol"
        src={`/brand/${size <= 24 ? "symbol-small" : "symbol"}.svg?v=20261023-craters`}
        width={size}
        height={size}
        alt=""
        aria-hidden="true"
      />
      <span
        className="name"
        aria-hidden="true"
        style={{ height: nameHeight, width: (nameHeight * 498.2497) / 66.9433 }}
      />
    </span>
  );
}
