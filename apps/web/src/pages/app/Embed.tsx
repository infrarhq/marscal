import { publicPath } from "@marscal/contracts";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "../../api";
import { Icon } from "../../components/icons";
import "../../components/public/embed-admin.css";
import {
  CopyButton,
  ErrorNote,
  Field,
  IconButton,
  Input,
  Segmented,
  Skeleton,
  useLoad,
} from "../../components/ui";
import { useT } from "../../i18n";
import { formatDuration } from "../../lib/time";
import { useMe } from "../../session";

type Mode = "inline" | "popup" | "floating";
type Theme = "light" | "dark" | "auto";
type Device = "desktop" | "mobile";

interface Target {
  value: string;
  label: string;
  group: string;
}

declare global {
  interface Window {
    Marscal?: { open: (path: string, opts?: { theme?: string }) => void };
  }
}

/**
 * Suggested button colours: Infrar palette tokens, resolved to hex at runtime
 * because the snippet runs on someone else's website.
 */
const SWATCHES = [
  { token: "--red-600", name: "embed.color.red" },
  { token: "--neutral-975", name: "embed.color.ink" },
  { token: "--azure-700", name: "embed.color.azure" },
  { token: "--cyan-800", name: "embed.color.cyan" },
  { token: "--success-700", name: "embed.color.green" },
  { token: "--steel-700", name: "embed.color.steel" },
] as const;

const HEX = /^#[0-9a-f]{6}$/i;

function tokenHex(token: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  return HEX.test(v) ? v.toLowerCase() : "";
}

/** Loads the public embed script into the app once, for the live preview. */
function loadEmbedScript(): Promise<NonNullable<Window["Marscal"]>> {
  if (window.Marscal) return Promise.resolve(window.Marscal);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "/embed.js";
    s.async = true;
    s.onload = () =>
      window.Marscal ? resolve(window.Marscal) : reject(new Error("embed.js did not load"));
    s.onerror = () => reject(new Error("embed.js did not load"));
    document.head.appendChild(s);
  });
}

function escapeAttr(v: string): string {
  return v
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const ch = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
}

/** Text colour for a button background, the same rule embed.js applies. */
function textOn(hex: string): "#141313" | "#ffffff" {
  if (!HEX.test(hex.trim())) return "#ffffff";
  return luminance(hex.trim()) > 0.45 ? "#141313" : "#ffffff";
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Tints the snippet: tags, attribute names, strings and comments. */
function highlight(code: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(<!--[\s\S]*?-->)|("[^"]*")|(<\/?[a-zA-Z]+|\/?>)|([a-zA-Z-]+)(?==)/g;
  let last = 0;
  for (let m = re.exec(code); m; m = re.exec(code)) {
    if (m.index > last) out.push(code.slice(last, m.index));
    const cls = m[1] ? "c" : m[2] ? "s" : m[3] ? "t" : "a";
    out.push(
      <span key={m.index} className={`ea-tok-${cls}`}>
        {m[0]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < code.length) out.push(code.slice(last));
  return out;
}

/** Whether the visitor's system prefers dark, for the "Match visitor" preview. */
function usePrefersDark(): boolean {
  const query = "(prefers-color-scheme: dark)";
  const [dark, setDark] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return dark;
}

export function EmbedPage() {
  const t = useT();
  const me = useMe();
  const events = useLoad(() => api.eventTypes(), []);
  const forms = useLoad(() => api.routingForms(), []);
  const loading = (events.loading && !events.data) || (forms.loading && !forms.data);

  const targets = useMemo<Target[]>(() => {
    const list: Target[] = [
      {
        value: publicPath(me.organisationSlug, `/${me.username}`),
        label: t("embed.target.profile"),
        group: t("embed.group.profile"),
      },
    ];
    for (const ev of events.data ?? []) {
      const parts = [ev.title, formatDuration(t, ev.durationMinutes)];
      if (ev.hidden) parts.push(t("embed.target.hidden"));
      list.push({
        value: ev.bookingPath,
        label: parts.join(" · "),
        group: t("embed.group.events"),
      });
    }
    for (const team of me.teams)
      list.push({
        value: publicPath(me.organisationSlug, `/team/${team.slug}`),
        label: team.name,
        group: t("embed.group.teams"),
      });
    for (const f of forms.data ?? [])
      list.push({
        value: publicPath(me.organisationSlug, `/forms/${f.slug}`),
        label: f.name,
        group: t("embed.group.forms"),
      });
    return list;
  }, [me, events.data, forms.data, t]);
  const groups = useMemo(() => [...new Set(targets.map((x) => x.group))], [targets]);

  const swatches = useMemo(
    () => SWATCHES.map((s) => ({ hex: tokenHex(s.token), name: t(s.name) })).filter((s) => s.hex),
    [t],
  );

  const [path, setPath] = useState(publicPath(me.organisationSlug, `/${me.username}`));
  const [mode, setMode] = useState<Mode>("inline");
  const [text, setText] = useState(() => t("embed.defaultText"));
  const [color, setColor] = useState(() => tokenHex("--red-600") || "#d42c50");
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>("light");

  const origin = window.location.origin;
  const buttonText = text.trim() || t("embed.defaultText");
  const fg = textOn(color);
  const ratio = contrast(color, fg);
  const scriptAttrs = `${theme === "light" ? "" : ` data-theme="${theme}"`}`;
  const scriptTag = `<script src="${origin}/embed.js"${scriptAttrs} async></script>`;

  const snippet = useMemo(() => {
    if (mode === "inline") {
      return `<!-- ${t("embed.snippet.inline")} -->\n<div data-marscal-inline="${escapeAttr(path)}" style="width:100%"></div>\n${scriptTag}`;
    }
    if (mode === "popup") {
      const style = `background:${color};color:${fg};border:0;border-radius:8px;padding:10px 18px;font:600 14px system-ui,sans-serif;cursor:pointer`;
      return `<!-- ${t("embed.snippet.popup")} -->\n<button type="button" data-marscal-popup="${escapeAttr(path)}" style="${style}">${escapeAttr(buttonText)}</button>\n${scriptTag}`;
    }
    return `<!-- ${t("embed.snippet.floating")} -->\n<script src="${origin}/embed.js"${scriptAttrs}\n  data-floating-path="${escapeAttr(path)}"\n  data-floating-text="${escapeAttr(buttonText)}"\n  data-floating-color="${escapeAttr(color)}" async></script>`;
  }, [mode, path, color, fg, buttonText, origin, scriptTag, scriptAttrs, t]);

  const noEvents = events.data !== undefined && events.data.length === 0;

  return (
    <div className="ea-studio">
      <div className="ea-config">
        <section className="ea-group">
          <label className="ea-label" htmlFor="embed-target">
            {t("embed.target")}
          </label>
          {loading ? (
            <Skeleton height={36} radius={8} />
          ) : (
            <select id="embed-target" value={path} onChange={(e) => setPath(e.target.value)}>
              {groups.map((g) => (
                <optgroup key={g} label={g}>
                  {targets
                    .filter((x) => x.group === g)
                    .map((x) => (
                      <option key={x.value} value={x.value}>
                        {x.label}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          )}
          <ErrorNote
            error={events.error ?? forms.error}
            title={t("embed.targetsError")}
            onRetry={() => {
              if (events.error) void events.reload();
              if (forms.error) void forms.reload();
            }}
          />
          {noEvents && (
            <p className="ea-hint">
              {t("embed.noEvents")}{" "}
              <Link to="/app/event-types/new">{t("embed.noEventsAction")}</Link>
            </p>
          )}
        </section>

        <ModeTiles mode={mode} onChange={setMode} />

        {mode !== "inline" && (
          <section className="ea-group">
            <Field label={t("embed.buttonText")} htmlFor="embed-text">
              <Input
                id="embed-text"
                value={text}
                maxLength={60}
                onChange={(e) => setText(e.target.value)}
              />
            </Field>
            <fieldset className="ea-colour">
              <legend className="ea-sub">{t("embed.buttonColor")}</legend>
              <div className="ea-swatches">
                {swatches.map((s) => (
                  <button
                    key={s.hex}
                    type="button"
                    className="ea-swatch"
                    style={{ background: s.hex }}
                    aria-pressed={color === s.hex}
                    aria-label={s.name}
                    title={s.name}
                    onClick={() => {
                      setColor(s.hex);
                      setHexDraft(null);
                    }}
                  >
                    {color === s.hex && <Icon name="check" size={14} />}
                  </button>
                ))}
                <span className="ea-custom">
                  <input
                    type="color"
                    value={color}
                    aria-label={t("embed.customColor")}
                    title={t("embed.customColor")}
                    onChange={(e) => {
                      setColor(e.target.value.toLowerCase());
                      setHexDraft(null);
                    }}
                  />
                  <Input
                    className="ea-hex"
                    value={hexDraft ?? color}
                    maxLength={7}
                    spellCheck={false}
                    aria-label={t("embed.hex")}
                    invalid={hexDraft !== null && !HEX.test(hexDraft)}
                    onChange={(e) => {
                      const v = e.target.value.trim();
                      const withHash = v.startsWith("#") ? v : `#${v}`;
                      setHexDraft(v);
                      if (HEX.test(withHash)) setColor(withHash.toLowerCase());
                    }}
                    onBlur={() => setHexDraft(null)}
                  />
                </span>
              </div>
              <p className={`ea-hint${ratio < 4.5 ? " warning" : ""}`}>
                {ratio < 4.5 && <Icon name="alert" size={14} />}
                {ratio < 4.5
                  ? t("embed.contrastLow", { ratio: ratio.toFixed(1) })
                  : t(fg === "#ffffff" ? "embed.contrastWhite" : "embed.contrastDark", {
                      ratio: ratio.toFixed(1),
                    })}
              </p>
            </fieldset>
          </section>
        )}

        <section className="ea-group">
          <span className="ea-label">{t("embed.options")}</span>
          <div className="ea-option">
            <div className="ea-option-text">
              <span id="embed-theme-label">{t("embed.theme")}</span>
              <span className="ea-option-hint">{t(`embed.themeHint.${theme}`)}</span>
            </div>
            <Segmented
              size="sm"
              value={theme}
              onChange={setTheme}
              label={t("embed.theme")}
              options={[
                { value: "light", label: t("theme.light") },
                { value: "dark", label: t("theme.dark") },
                { value: "auto", label: t("embed.themeAuto") },
              ]}
            />
          </div>
          <div className="ea-option">
            <div className="ea-option-text">
              <span>{t("embed.accent")}</span>
              <span className="ea-option-hint">{t("embed.accentHint")}</span>
            </div>
            <span className="ea-accent" title={t("embed.accentLocked")}>
              <span className="ea-accent-dot" aria-hidden="true" />
              {t("embed.accentBrand")}
              <Icon name="lock" size={14} />
            </span>
          </div>
        </section>

        <section className="ea-code" aria-labelledby="embed-code-title">
          <div className="ea-code-head">
            <div className="ea-code-text">
              <h2 id="embed-code-title">{t("embed.code")}</h2>
              <p>{t(`embed.where.${mode}`)}</p>
            </div>
            <CopyButton text={snippet} label={t("embed.copyCode")} />
          </div>
          <pre className="ea-snippet">
            <code>{highlight(snippet)}</code>
          </pre>
          <ul className="ea-notes">
            <li>
              <Icon name="zap" size={14} />
              <span>
                {t("embed.eventsHint.before")} <code>marscal:booked</code>{" "}
                {t("embed.eventsHint.after")}
              </span>
            </li>
            <li>
              <Icon name="shield" size={14} />
              <span>{t("embed.cspHint", { origin })}</span>
            </li>
          </ul>
        </section>
      </div>

      <Preview mode={mode} path={path} theme={theme} text={buttonText} color={color} fg={fg} />
    </div>
  );
}

/** Wireframe tile for each embed type; a radio group with arrow key support. */
function ModeTiles({ mode, onChange }: { mode: Mode; onChange: (m: Mode) => void }) {
  const t = useT();
  const modes: Mode[] = ["inline", "popup", "floating"];
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = modes.indexOf(mode);
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    const next = modes[(i + step + modes.length) % modes.length] ?? "inline";
    onChange(next);
    e.currentTarget.querySelector<HTMLElement>(`[data-mode="${next}"]`)?.focus();
  };
  return (
    <section className="ea-group">
      <span className="ea-label" id="embed-mode-label">
        {t("embed.mode")}
      </span>
      <div
        className="ea-tiles"
        role="radiogroup"
        aria-labelledby="embed-mode-label"
        onKeyDown={onKey}
      >
        {modes.map((m) => (
          // biome-ignore lint/a11y/useSemanticElements: visual tiles drawn as a radio group
          <button
            key={m}
            type="button"
            role="radio"
            data-mode={m}
            aria-checked={mode === m}
            tabIndex={mode === m ? 0 : -1}
            className={`ea-tile${mode === m ? " selected" : ""}`}
            onClick={() => onChange(m)}
          >
            <span className={`ea-wire ${m}`} aria-hidden="true">
              <i />
              <i />
              <i />
              <b />
            </span>
            <span className="ea-tile-label">{t(`embed.mode.${m}`)}</span>
          </button>
        ))}
      </div>
      <p className="ea-hint">{t(`embed.mode.${mode}Text`)}</p>
    </section>
  );
}

function Preview({
  mode,
  path,
  theme,
  text,
  color,
  fg,
}: {
  mode: Mode;
  path: string;
  theme: Theme;
  text: string;
  color: string;
  fg: string;
}) {
  const t = useT();
  const prefersDark = usePrefersDark();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(560);
  const [error, setError] = useState<unknown>();
  const [device, setDevice] = useState<Device>("desktop");
  const [reload, setReload] = useState(0);
  const params = new URLSearchParams({ theme });
  const src = `/embed${path}?${params}`;
  const siteTheme = theme === "auto" ? (prefersDark ? "dark" : "light") : theme;

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== frameRef.current?.contentWindow)
        return;
      const data = e.data as { type?: unknown; height?: unknown } | null;
      if (data && data.type === "marscal:resize" && typeof data.height === "number")
        setHeight(Math.max(200, Math.ceil(data.height)));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const openDemo = async () => {
    try {
      setError(undefined);
      const marscal = await loadEmbedScript();
      marscal.open(path, { theme });
    } catch {
      setError(new Error(t("embed.scriptFailed")));
    }
  };

  const buttonStyle = { background: color, color: fg };

  return (
    <section className="ea-preview" aria-labelledby="embed-preview-title">
      <div className="ea-preview-head">
        <div className="ea-preview-text">
          <h2 id="embed-preview-title">{t("embed.preview")}</h2>
          <p>{t("embed.previewHint")}</p>
        </div>
        <div className="ea-preview-tools">
          <Segmented
            size="sm"
            value={device}
            onChange={setDevice}
            label={t("embed.device")}
            options={[
              { value: "desktop", label: t("embed.device.desktop") },
              { value: "mobile", label: t("embed.device.mobile") },
            ]}
          />
          <IconButton
            icon="refresh"
            label={t("embed.reload")}
            onClick={() => {
              setError(undefined);
              setReload((n) => n + 1);
            }}
          />
        </div>
      </div>
      {/* App themed, outside the simulated site, so it stays readable whatever the site theme. */}
      {mode !== "inline" && <ErrorNote error={error} onRetry={() => void openDemo()} />}
      <div className="ea-stage">
        <div className={`ea-browser ${device}`} data-site-theme={siteTheme}>
          <div className="ea-browser-bar" aria-hidden="true">
            <span className="ea-dots">
              <i />
              <i />
              <i />
            </span>
            <span className="ea-url">
              <Icon name="lock" size={12} />
              {t("embed.yourSite")}
            </span>
            <span className="ea-dots-balance" />
          </div>
          <div className="ea-site">
            <div className="ea-site-head" aria-hidden="true">
              <span className="ea-site-brand">
                <span className="ea-site-mark" />
                {t("embed.site.name")}
              </span>
              <span className="ea-site-nav">
                <i />
                <i />
                <i />
              </span>
            </div>
            <div className={`ea-site-body ${mode}`}>
              <div className="ea-site-hero" aria-hidden="true">
                <span className="ea-site-over">{t("embed.site.overline")}</span>
                <span className="ea-site-title">{t("embed.site.title")}</span>
                <span className="ea-site-lead">{t("embed.site.lead")}</span>
              </div>
              {mode === "inline" ? (
                <iframe
                  ref={frameRef}
                  key={`${src}#${reload}`}
                  src={src}
                  title={t("embed.preview")}
                  style={{ height }}
                  className="ea-frame"
                />
              ) : (
                <>
                  <div className="ea-site-lines" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                  {mode === "popup" ? (
                    <button
                      type="button"
                      className="ea-demo-btn"
                      style={buttonStyle}
                      onClick={openDemo}
                    >
                      {text}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="ea-demo-btn floating"
                      style={buttonStyle}
                      onClick={openDemo}
                    >
                      <Icon name="calendar" size={16} />
                      {text}
                    </button>
                  )}
                  <div className="ea-site-lines short" aria-hidden="true">
                    <span />
                    <span />
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
