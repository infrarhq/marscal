/** Approved artwork. `size` is the symbol's visual height in pixels. */
export function Wordmark({ size = 22 }: { size?: number }) {
  const nameHeight = size * 0.794; // The file keeps a thin margin, so browsers do not clip the letters.
  return (
    <span
      className="wordmark"
      role="img"
      aria-label="Marscal"
      style={{ gap: Math.round(size * 0.22) }}
    >
      <img
        className="wordmark-symbol"
        src={`/brand/${size <= 24 ? "symbol-small" : "symbol"}.svg?v=20261224-fault`}
        width={size}
        height={size}
        alt=""
        aria-hidden="true"
      />
      <span
        className="name"
        aria-hidden="true"
        style={{
          height: nameHeight,
          width: nameHeight * 4.3645,
          marginBottom: size * 0.08,
        }}
      />
    </span>
  );
}
