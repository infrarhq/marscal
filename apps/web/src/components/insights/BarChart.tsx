import {
  type KeyboardEvent,
  type PointerEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { niceTicks } from "./range";

export interface ChartSeries {
  key: string;
  label: string;
  /** A CSS colour, always a chart token such as `var(--chart-1)`. */
  color: string;
}

export interface ChartDatum {
  key: string;
  /** Short axis label. */
  tick: string;
  /** Full label for the tooltip. */
  title: string;
  /** One value per series, stacked bottom to top in series order. */
  values: number[];
  /** Draws a quiet band behind the column (weekends). */
  shaded?: boolean;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w !== undefined) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Bar with a rounded data end and a square baseline. */
function barPath(x: number, top: number, w: number, h: number, radius: number): string {
  const r = Math.max(0, Math.min(radius, w / 2, h));
  return `M${x},${top + h}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${top + h}Z`;
}

const M = { top: 8, right: 4, bottom: 26, left: 32 };
const GAP = 2;

/**
 * Picks the axis labels that fit: the first level (dense to sparse) whose
 * spacing clears `minGap`, thinned further when even the sparsest is too
 * dense. The active column always gets its label; neighbours that would
 * collide with it are dropped.
 */
function labelIndices(
  n: number,
  band: number,
  minGap: number,
  levels: number[][] | undefined,
  active: number | null,
): Set<number> {
  const all = Array.from({ length: n }, (_, i) => i);
  const options = [all, ...(levels ?? [])];
  const spacing = (list: number[]) => {
    let min = Number.POSITIVE_INFINITY;
    for (let i = 1; i < list.length; i++)
      min = Math.min(min, ((list[i] ?? 0) - (list[i - 1] ?? 0)) * band);
    return min;
  };
  let chosen = options.find((list) => spacing(list) >= minGap);
  if (!chosen) {
    const sparse = options[options.length - 1] ?? all;
    const step = Math.max(1, Math.ceil(minGap / Math.max(spacing(sparse), 1)));
    chosen = sparse.filter((_, i) => i % step === 0);
  }
  const out = new Set(chosen);
  if (active !== null) {
    for (const i of out) if (i !== active && Math.abs(i - active) * band < minGap) out.delete(i);
    out.add(active);
  }
  return out;
}

/**
 * Responsive stacked column chart drawn as inline SVG: hairline grid, clean
 * integer ticks, thinned axis labels and a tooltip with exact values. The
 * hovered or keyboard selected column is the only thing drawn in
 * `--chart-highlight`; the series use the azure and steel chart tokens.
 */
export function BarChart({
  data,
  series,
  label,
  height = 200,
  minLabelGap = 56,
  labelLevels,
  formatNumber,
  totalLabel,
}: {
  data: ChartDatum[];
  series: ChartSeries[];
  /** Accessible name of the chart. */
  label: string;
  height?: number;
  minLabelGap?: number;
  /** Sparser sets of column indices to label when every column does not fit. */
  labelLevels?: number[][];
  formatNumber: (n: number) => string;
  totalLabel?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const tipId = useId();

  const iw = Math.max(0, width - M.left - M.right);
  const ih = height - M.top - M.bottom;
  const n = data.length;
  const totals = data.map((d) => d.values.reduce((a, b) => a + b, 0));
  const ticks = niceTicks(Math.max(0, ...totals));
  const top = ticks[ticks.length - 1] ?? 1;
  const band = n ? iw / n : 0;
  const barW = Math.max(1, Math.min(16, band * 0.56, band - GAP));
  const y = (v: number) => ih - (v / top) * ih;
  const labels = labelIndices(n, band, minLabelGap, labelLevels, active);

  function onPointer(e: PointerEvent<SVGRectElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.floor(((e.clientX - box.left) / box.width) * n);
    setActive(i >= 0 && i < n ? i : null);
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (!n) return;
    const from = active ?? -1;
    let next: number | null = null;
    if (e.key === "ArrowRight") next = Math.min(n - 1, from + 1);
    else if (e.key === "ArrowLeft") next = from < 0 ? n - 1 : Math.max(0, from - 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = n - 1;
    else if (e.key === "Escape" && active !== null) {
      e.stopPropagation();
      setActive(null);
      return;
    }
    if (next === null) return;
    e.preventDefault();
    setActive(next);
  }

  const activeDatum = active !== null ? data[active] : undefined;
  const activeX = active !== null ? M.left + (active + 0.5) * band : 0;
  const tipLeft = activeX < width / 2;

  return (
    // biome-ignore lint/a11y/useSemanticElements: an interactive chart has no native element
    <div
      className="ins-chart"
      ref={ref}
      style={{ height }}
      role="group"
      aria-label={label}
      aria-describedby={activeDatum ? tipId : undefined}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: arrow keys move the selected column and announce its values
      tabIndex={0}
      onKeyDown={onKey}
      onBlur={() => setActive(null)}
    >
      {width > 0 && (
        <svg
          className="chart"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          aria-hidden="true"
        >
          <g transform={`translate(${M.left},${M.top})`}>
            {data.map((d, i) =>
              d.shaded ? (
                <rect
                  key={`s${d.key}`}
                  className="ins-shade"
                  x={i * band}
                  y={0}
                  width={band}
                  height={ih}
                />
              ) : null,
            )}
            {active !== null && (
              <rect className="ins-hover-band" x={active * band} y={0} width={band} height={ih} />
            )}
            {ticks.map((v) => (
              <g key={v} transform={`translate(0,${y(v)})`}>
                <line
                  className={v === 0 ? "ins-baseline" : "grid"}
                  x1={0}
                  x2={iw}
                  strokeWidth={1}
                  shapeRendering="crispEdges"
                />
                <text x={-10} dy="0.32em" textAnchor="end" className="ins-tick">
                  {formatNumber(v)}
                </text>
              </g>
            ))}
            {data.map((d, i) => {
              const x = i * band + (band - barW) / 2;
              const lastNonZero = d.values.reduce((acc, v, j) => (v > 0 ? j : acc), -1);
              let acc = 0;
              let drawn = 0;
              return (
                <g key={d.key}>
                  {d.values.map((v, j) => {
                    if (v <= 0) return null;
                    const segTop = y(acc + v);
                    const segBottom = y(acc) - (drawn > 0 ? GAP : 0);
                    acc += v;
                    drawn += 1;
                    const h = Math.max(1, segBottom - segTop);
                    const s = series[j];
                    return (
                      <path
                        key={s?.key ?? j}
                        d={barPath(x, segBottom - h, barW, h, j === lastNonZero ? 3 : 0)}
                        fill={s?.color}
                      />
                    );
                  })}
                </g>
              );
            })}
            {active !== null && (
              <rect
                className="ins-marker"
                x={active * band + (band - barW) / 2}
                y={ih + 1}
                width={barW}
                height={2}
                rx={1}
              />
            )}
            {data.map((d, i) =>
              labels.has(i) ? (
                <text
                  key={d.key}
                  x={(i + 0.5) * band}
                  y={ih + 19}
                  textAnchor={
                    // Keep the first and last labels inside the plot.
                    i === 0 && band < minLabelGap
                      ? "start"
                      : i === n - 1 && band < minLabelGap
                        ? "end"
                        : "middle"
                  }
                  dx={
                    i === 0 && band < minLabelGap
                      ? -band / 2
                      : i === n - 1 && band < minLabelGap
                        ? band / 2
                        : 0
                  }
                  className={`ins-tick${i === active ? " is-active" : ""}`}
                >
                  {d.tick}
                </text>
              ) : null,
            )}
            <rect
              className="ins-hit"
              x={0}
              y={0}
              width={iw}
              height={ih + M.bottom}
              onPointerMove={onPointer}
              onPointerDown={onPointer}
              onPointerLeave={() => setActive(null)}
            />
          </g>
        </svg>
      )}
      {activeDatum && (
        <div
          id={tipId}
          className="ins-tip"
          role="status"
          style={
            tipLeft
              ? { left: Math.min(activeX + band / 2 + 8, width - 168), top: M.top }
              : { right: Math.min(width - activeX + band / 2 + 8, width - 168), top: M.top }
          }
        >
          <div className="ins-tip-title">{activeDatum.title}</div>
          {series.map((s, j) => (
            <div key={s.key} className="ins-tip-row">
              <span className="ins-swatch" style={{ background: s.color }} />
              <span className="grow">{s.label}</span>
              <span className="ins-tip-value">{formatNumber(activeDatum.values[j] ?? 0)}</span>
            </div>
          ))}
          {series.length > 1 && totalLabel && (
            <div className="ins-tip-row ins-tip-total">
              <span className="grow">{totalLabel}</span>
              <span className="ins-tip-value">
                {formatNumber(activeDatum.values.reduce((a, b) => a + b, 0))}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Legend chips: swatch, label and an optional total. */
export function Legend({
  series,
  totals,
  formatNumber,
}: {
  series: ChartSeries[];
  totals?: number[];
  formatNumber?: (n: number) => string;
}) {
  return (
    <ul className="ins-legend">
      {series.map((s, i) => (
        <li key={s.key}>
          <span className="ins-swatch" style={{ background: s.color }} />
          {s.label}
          {totals && totals[i] !== undefined && (
            <span className="ins-legend-value">
              {formatNumber ? formatNumber(totals[i] ?? 0) : totals[i]}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
