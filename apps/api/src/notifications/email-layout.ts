/** The shared email layout: palette, blocks and the HTML and text renderers. */
import { t } from "./i18n.js";

export interface EmailContext {
  instanceName: string;
  publicUrl: string;
  secret: Buffer;
  /** Whose email it is, when that organisation has a logo of its own. */
  organisation?: {
    name: string;
    logo: { url: string; width: number; height: number };
  };
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );

/*
 * Email design tokens. Email clients do not support CSS custom properties, so
 * the Infrar palette values are spelled out here, named after their role.
 */
const C = {
  backdrop: "#F3F2F1", // neutral/100
  surface: "#FFFFFF", // neutral/0
  sunken: "#F3F2F1", // neutral/100
  footer: "#FBFAF9", // neutral/50
  border: "#EAE8E7", // neutral/200
  dash: "#D7D6D4", // neutral/300
  text: "#141313", // neutral/975
  secondary: "#5A5756", // neutral/800
  muted: "#747170", // neutral/700
  // neutral/700 falls just short of AA on the sunken ticket, so quiet text there uses neutral/800.
  labelOnSunken: "#5A5756", // neutral/800
  onPrimary: "#FBFAF9", // neutral/50
  link: "#0660B7", // azure/700
  red: "#D42C50", // red/600
  magenta: "#DE4688", // magenta/500
};

export type Tone = "success" | "warning" | "neutral";
const TONES: Record<Tone, { bg: string; fg: string; dot: string; border: string }> = {
  success: { bg: "#D3F1D9", fg: "#016C34", dot: "#259F56", border: "#D3F1D9" },
  warning: { bg: "#FFE2CA", fg: "#5B3100", dot: "#EC8904", border: "#FFE2CA" },
  neutral: { bg: "#FFFFFF", fg: "#5A5756", dot: "#918E8D", border: "#EAE8E7" },
};

// Emails load no fonts: these show where they are installed, the system font elsewhere (docs/brand.md).
const SYSTEM = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const TEXT_FONT = `'Host Grotesk',${SYSTEM}`;
const DISPLAY_FONT = `'Space Grotesk',${SYSTEM}`;
const MONO_FONT = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";

export interface EmailAction {
  label: string;
  url: string;
}

export interface TicketItem {
  label: string;
  value: string;
  /** Second, quieter line under the value. */
  detail?: string;
  /** Shows the detail in monospace, for URLs and numbers. */
  mono?: boolean;
  /** Reads as supporting detail, such as a guest's answers, rather than a key fact. */
  quiet?: boolean;
  link?: EmailAction;
}

/** A time figure, with the 12 hour clock's AM or PM set apart. */
export interface Figure {
  time: string;
  suffix?: string;
}

/** The booking summary drawn as a ticket: what, when, then where and who. */
export interface EmailTicket {
  title: string;
  subtitle?: string;
  status?: { label: string; tone: Tone };
  /** Strikes the title and time through, for cancelled or replaced meetings. */
  struck?: boolean;
  when: {
    weekday: string;
    day: string;
    month: string;
    start: Figure;
    end: Figure;
    /** Localised range around `{start}` and `{end}`. */
    range: string;
    date: string;
    zone: string;
  };
  items: TicketItem[];
}

export interface Layout {
  heading: string;
  intro?: string;
  /** Label and value pairs. They form the plain text summary, and the HTML one without a ticket. */
  rows: [string, string][];
  /** One-time code shown large, in the display face. */
  code?: string;
  codeNote?: string;
  ticket?: EmailTicket;
  /** The one dark primary button. */
  action?: EmailAction;
  /** Quiet text links next to the primary button. */
  links?: EmailAction[];
  /** A muted line under the actions, such as how to reply. */
  aside?: string;
  note?: { title: string; body: string };
  /** Why the recipient got this email, in the footer. */
  why?: string;
  /** Inbox preview text. Defaults to the intro. */
  preheader?: string;
}

const RESPONSIVE_CSS = `@media only screen and (max-width:600px){
.mc-wrap{padding:16px 8px!important}
.mc-px{padding-left:24px!important;padding-right:24px!important}
.mc-tpad{padding-left:16px!important;padding-right:16px!important}
.mc-fig{font-size:26px!important;line-height:32px!important;letter-spacing:-0.5px!important}
.mc-code{font-size:44px!important;line-height:52px!important}
.mc-head,.mc-head tbody,.mc-head tr,.mc-head td{display:block!important;width:100%!important}
.mc-head .mc-status{padding:8px 0 0!important;text-align:left!important}
.mc-actions,.mc-actions tbody,.mc-actions tr,.mc-actions td{display:block!important;width:100%!important}
.mc-actions .mc-btn{display:block!important;text-align:center!important}
.mc-actions .mc-lc{padding:14px 0 0!important}
}`;

/** Escapes text and keeps its line breaks. */
const lines = (s: string) => esc(s).replace(/\n/g, "<br>");

const BARE_URL = /\bhttps?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]]/g;

/** Escapes text, keeps line breaks and turns bare web addresses into links. */
function richText(s: string): string {
  // Find addresses in the raw text, so quotes and ampersands around them are not taken in.
  let out = "";
  let last = 0;
  for (const m of s.matchAll(BARE_URL)) {
    const url = esc(m[0]);
    out += `${lines(s.slice(last, m.index))}<a href="${url}" style="color:${C.link};text-decoration:underline">${url}</a>`;
    last = m.index + m[0].length;
  }
  return out + lines(s.slice(last));
}

function paragraphs(s: string, style: string, first = "0"): string {
  return s
    .trim()
    .split(/\n\s*\n/)
    .map((p, i) => `<p style="margin:${i === 0 ? first : "12px"} 0 0;${style}">${richText(p)}</p>`)
    .join("");
}

function pill(status: NonNullable<EmailTicket["status"]>): string {
  const tone = TONES[status.tone];
  return `<span style="display:inline-block;padding:3px 8px;border:1px solid ${tone.border};border-radius:999px;background:${tone.bg};color:${tone.fg};font-size:12px;line-height:16px;font-weight:500;white-space:nowrap"><span style="color:${tone.dot};font-size:10px;line-height:16px;vertical-align:top">&#9679;</span>&nbsp;${esc(status.label)}</span>`;
}

function figureHtml(f: Figure, struck: boolean): string {
  const suffix = f.suffix
    ? `<span style="font-size:14px;line-height:20px;letter-spacing:0;color:${C.secondary}">&nbsp;${esc(f.suffix)}</span>`
    : "";
  const strike = struck ? "text-decoration:line-through;" : "";
  return `<span style="white-space:nowrap;${strike}">${esc(f.time)}${suffix}</span>`;
}

function ticketHtml(tk: EmailTicket): string {
  const strike = tk.struck ? "text-decoration:line-through;" : "";
  const figColor = tk.struck ? C.muted : C.text;
  const w = tk.when;
  const range = w.range
    .split(/(\{start\}|\{end\})/)
    .filter(Boolean)
    .map((part) =>
      part === "{start}"
        ? figureHtml(w.start, !!tk.struck)
        : part === "{end}"
          ? figureHtml(w.end, !!tk.struck)
          : `<span style="font-family:${TEXT_FONT};font-size:14px;line-height:20px;letter-spacing:0;color:${C.labelOnSunken}">&nbsp;${esc(part.trim())}&nbsp;</span>`,
    )
    .join("");
  const subtitle = tk.subtitle
    ? `<div style="margin-top:2px;font-size:13px;line-height:18px;color:${C.labelOnSunken}">${esc(tk.subtitle)}</div>`
    : "";
  const status = tk.status
    ? `<td class="mc-status" valign="top" align="right" style="padding-left:12px;white-space:nowrap">${pill(tk.status)}</td>`
    : "";
  const items = tk.items
    .map((it, i) => {
      const detail = it.detail
        ? `<div style="margin-top:2px;${it.mono ? `font-family:${MONO_FONT};font-size:12px;line-height:16px;word-break:break-all;` : "font-size:13px;line-height:18px;"}color:${C.labelOnSunken}">${lines(it.detail)}</div>`
        : "";
      const link = it.link
        ? `<td valign="middle" align="right" style="padding-left:12px;white-space:nowrap"><a href="${esc(it.link.url)}" style="color:${C.link};font-size:13px;line-height:18px;font-weight:500;text-decoration:none">${esc(it.link.label)}&nbsp;&#8599;</a></td>`
        : "";
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:${i === 0 ? 0 : 16}px"><tr><td valign="top">
<div style="font-size:12px;line-height:16px;font-weight:500;color:${C.labelOnSunken}">${esc(it.label)}</div>
<div style="margin-top:2px;font-size:14px;line-height:20px;font-weight:${it.quiet ? 400 : 500};color:${C.text}">${lines(it.value)}</div>${detail}</td>${link}</tr></table>`;
    })
    .join("\n");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.sunken}" style="background:${C.sunken};border-radius:12px;border-collapse:separate">
<tr><td class="mc-tpad" style="padding:24px 24px 20px">
<table role="presentation" class="mc-head" width="100%" cellpadding="0" cellspacing="0"><tr><td valign="top">
<div style="font-family:${DISPLAY_FONT};font-size:18px;line-height:24px;color:${C.text};${strike}">${esc(tk.title)}</div>${subtitle}</td>${status}</tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px"><tr>
<td valign="middle" width="64" style="width:64px"><table role="presentation" width="64" cellpadding="0" cellspacing="0" bgcolor="${C.surface}" style="width:64px;background:${C.surface};border:1px solid ${C.border};border-radius:10px;border-collapse:separate"><tr><td align="center" style="padding:8px 0 10px">
<div style="font-size:11px;line-height:16px;font-weight:500;letter-spacing:0.6px;text-transform:uppercase;color:${C.muted}">${esc(w.weekday)}</div>
<div style="font-family:${DISPLAY_FONT};font-size:32px;line-height:36px;letter-spacing:-1px;font-variant-numeric:tabular-nums;color:${figColor}">${esc(w.day)}</div>
<div style="font-size:12px;line-height:16px;color:${C.muted}">${esc(w.month)}</div>
</td></tr></table></td>
<td valign="middle" style="padding-left:20px">
<div class="mc-fig" style="font-family:${DISPLAY_FONT};font-size:32px;line-height:36px;letter-spacing:-1px;font-variant-numeric:tabular-nums;color:${figColor}">${range}</div>
<div style="margin-top:4px;font-size:13px;line-height:18px;color:${C.secondary}">${esc(w.date)}&nbsp;&middot; ${esc(w.zone)}</div>
</td></tr></table>
</td></tr>
<tr><td style="font-size:0;line-height:0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td width="8" height="16" bgcolor="${C.surface}" style="width:8px;height:16px;background:${C.surface};border-radius:0 8px 8px 0;font-size:0;line-height:0">&nbsp;</td>
<td style="padding:0 12px"><div style="height:0;border-top:1px dashed ${C.dash};font-size:0;line-height:0">&nbsp;</div></td>
<td width="8" height="16" bgcolor="${C.surface}" style="width:8px;height:16px;background:${C.surface};border-radius:8px 0 0 8px;font-size:0;line-height:0">&nbsp;</td>
</tr></table></td></tr>
<tr><td class="mc-tpad" style="padding:20px 24px 24px">
${items}
</td></tr></table>`;
}

/** Without a ticket, label and value pairs still read as one calm summary block. */
function rowsHtml(rows: [string, string][]): string {
  const items = rows
    .map(
      ([k, v], i) =>
        `<div style="margin-top:${i === 0 ? 0 : 12}px;font-size:12px;line-height:16px;font-weight:500;color:${C.labelOnSunken}">${esc(k)}</div><div style="margin-top:2px;font-size:14px;line-height:20px;color:${C.text}">${richText(v)}</div>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.sunken}" style="background:${C.sunken};border-radius:12px;border-collapse:separate"><tr><td class="mc-tpad" style="padding:20px 24px">${items}</td></tr></table>`;
}

function codeHtml(code: string, note?: string): string {
  // Two groups read more easily; spacing, not a space, so copying keeps the digits whole.
  const half = code.length >= 6 && code.length % 2 === 0 ? code.length / 2 : 0;
  const groups = half ? [code.slice(0, half), code.slice(half)] : [code];
  const digits = groups
    .map(
      (g, i) => `<span style="${i ? "padding-left:24px;" : ""}white-space:nowrap">${esc(g)}</span>`,
    )
    .join("");
  const expiry = note
    ? `<div style="margin-top:12px;font-size:13px;line-height:18px;color:${C.secondary}">${esc(note)}</div>`
    : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.sunken}" style="background:${C.sunken};border-radius:12px;border-collapse:separate"><tr><td align="center" style="padding:24px">
<div class="mc-code" style="font-family:${DISPLAY_FONT};font-size:56px;line-height:60px;font-weight:200;letter-spacing:-1px;font-variant-numeric:tabular-nums;color:${C.text};white-space:nowrap">${digits}</div>${expiry}
</td></tr></table>`;
}

function actionsHtml(l: Layout): string {
  const links = l.links ?? [];
  if (!l.action && links.length === 0) return l.aside ? paragraphs(l.aside, mutedSmall) : "";
  const cells: string[] = [];
  if (l.action)
    cells.push(
      `<td bgcolor="${C.text}" style="background:${C.text};border-radius:8px"><a class="mc-btn" href="${esc(l.action.url)}" style="display:inline-block;padding:12px 20px;font-family:${TEXT_FONT};font-size:14px;line-height:20px;font-weight:500;color:${C.onPrimary};text-decoration:none;border-radius:8px;white-space:nowrap">${esc(l.action.label)}</a></td>`,
    );
  links.forEach((link, i) => {
    const pad = l.action || i > 0 ? "padding-left:24px;" : "";
    cells.push(
      `<td class="mc-lc" style="${pad}white-space:nowrap"><a href="${esc(link.url)}" style="font-size:13px;line-height:18px;font-weight:500;color:${C.secondary};text-decoration:underline">${esc(link.label)}</a></td>`,
    );
  });
  const aside = l.aside ? paragraphs(l.aside, mutedSmall, "16px") : "";
  return `<table role="presentation" class="mc-actions" cellpadding="0" cellspacing="0"><tr>${cells.join("")}</tr></table>${aside}`;
}

const mutedSmall = `font-size:13px;line-height:18px;color:${C.muted}`;

function noteHtml(note: NonNullable<Layout["note"]>): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding-left:12px;border-left:2px solid ${C.border}">
<div style="font-size:13px;line-height:18px;font-weight:500;color:${C.text}">${esc(note.title)}</div>
<div style="margin-top:2px;${mutedSmall}">${esc(note.body)}</div>
</td></tr></table>`;
}

/** "Sent by Acme through Marscal", or just "Sent by Marscal" on an unnamed instance. */
function sentBy(instance: string): string {
  return instance.trim().toLowerCase() === "marscal" || !instance.trim()
    ? t("footer_marscal")
    : t("footer", { instance });
}

/** The logo at the top. Its text stands in for it where pictures are blocked or it was replaced. */
function logoHtml(ctx: EmailContext): string {
  const { url, width, height, alt } = ctx.organisation
    ? { ...ctx.organisation.logo, alt: ctx.organisation.name }
    : {
        url: `${ctx.publicUrl.replace(/\/$/, "")}/brand/logo-email.png`,
        width: 146,
        height: 24,
        alt: "Marscal",
      };
  return `<img src="${esc(url)}" width="${width}" height="${height}" alt="${esc(alt)}" style="display:block;border:0;outline:none;width:${width}px;height:${height}px;font-size:14px;line-height:20px;font-weight:500;color:${C.text}" />`;
}

/**
 * Branded HTML that survives email clients (tables, inline styles, no web
 * fonts or external CSS), plus a plain-text twin with the same content.
 */
export function renderEmail(ctx: EmailContext, l: Layout): { html: string; text: string } {
  const rows = l.rows.filter(([, v]) => v);
  const footer = sentBy(ctx.organisation?.name ?? ctx.instanceName);
  const blocks: string[] = [];
  blocks.push(
    `<h1 style="margin:0;font-family:${DISPLAY_FONT};font-size:24px;line-height:30px;font-weight:400;letter-spacing:-0.5px;color:${C.text}">${esc(l.heading)}</h1>${
      l.intro
        ? paragraphs(l.intro, `font-size:14px;line-height:20px;color:${C.secondary}`, "8px")
        : ""
    }`,
  );
  if (l.code) blocks.push(codeHtml(l.code, l.codeNote));
  if (l.ticket) blocks.push(ticketHtml(l.ticket));
  else if (rows.length) blocks.push(rowsHtml(rows));
  const actions = actionsHtml(l);
  if (actions) blocks.push(actions);
  if (l.note) blocks.push(noteHtml(l.note));

  const preheader = (l.preheader ?? l.intro ?? "").replace(/\s+/g, " ").trim();
  const body = blocks
    .map((b, i) => `<tr><td style="padding-top:${i === 0 ? 0 : 24}px">${b}</td></tr>`)
    .join("\n");
  const why = l.why ? `<p style="margin:4px 0 0;color:${C.muted}">${esc(l.why)}</p>` : "";

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(l.heading)}</title><style>${RESPONSIVE_CSS}</style></head>
<body style="margin:0;padding:0;background:${C.backdrop};font-family:${TEXT_FONT};color:${C.text};-webkit-text-size-adjust:100%">
${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${esc(preheader)}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.backdrop}" style="background:${C.backdrop}"><tr><td class="mc-wrap" align="center" style="padding:32px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" bgcolor="${C.surface}" style="width:100%;max-width:560px;background:${C.surface};border:1px solid ${C.border};border-radius:16px;border-collapse:separate;overflow:hidden;font-family:${TEXT_FONT}">
<tr><td height="4" bgcolor="${C.red}" style="height:4px;font-size:0;line-height:4px;background:${C.red};background-image:linear-gradient(90deg,${C.red},${C.magenta});border-radius:16px 16px 0 0">&nbsp;</td></tr>
<tr><td class="mc-px" style="padding:28px 40px 0">${logoHtml(ctx)}</td></tr>
<tr><td class="mc-px" style="padding:32px 40px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${body}
</table></td></tr>
<tr><td class="mc-px" bgcolor="${C.footer}" style="padding:20px 40px 24px;background:${C.footer};border-top:1px solid ${C.border};border-radius:0 0 16px 16px;font-size:12px;line-height:16px">
<p style="margin:0;font-weight:500;color:${C.secondary}">${esc(footer)}</p>${why}
</td></tr>
</table></td></tr></table></body></html>`;

  const text = [
    [l.heading, l.intro ?? ""].filter(Boolean).join("\n"),
    l.code ? [l.code, l.codeNote ?? ""].filter(Boolean).join("\n") : "",
    rows.map(([k, v]) => `${k}: ${v}`).join("\n"),
    [l.action, ...(l.links ?? [])]
      .filter((a): a is EmailAction => !!a)
      .map((a) => `${a.label}: ${a.url}`)
      .join("\n"),
    l.aside ?? "",
    l.note ? `${l.note.title}\n${l.note.body}` : "",
    [footer, l.why ?? ""].filter(Boolean).join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
  return { html, text };
}
