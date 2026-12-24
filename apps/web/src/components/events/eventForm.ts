import type {
  EventType,
  EventTypeInput,
  HostInput,
  Location,
  Question,
  TeamMember,
} from "@marscal/contracts";

/**
 * Event colours. Event colours are categories, so they use the quiet Infrar
 * tints (steel, azure, cyan) or no colour at all: never the red or magenta
 * families, which belong to the red budget and to brand moments. The hex is
 * what the API stores; the UI renders it through tokens (eventColorVars).
 */
export const EVENT_COLORS = [
  { key: "steel", hex: "#626F8E", bar: "var(--chart-2)", tint: "--tint-steel" },
  { key: "azure", hex: "#1183F3", bar: "var(--chart-1)", tint: "--tint-azure" },
  { key: "cyan", hex: "#0BCEEE", bar: "var(--on-tint-cyan)", tint: "--tint-cyan" },
] as const;
export type EventColorKey = (typeof EVENT_COLORS)[number]["key"] | "none";

/**
 * Colours saved before the palette was narrowed map to the nearest tint
 * (red and the warm colours to steel or azure, green to cyan, purple to
 * azure). Unknown custom colours show as no colour.
 */
const LEGACY_COLORS: Record<string, string> = {
  "#D42C50": "#1183F3",
  "#DE4688": "#626F8E",
  "#259F56": "#0BCEEE",
  "#EC8904": "#626F8E",
  "#9D67E9": "#1183F3",
};

/** The palette hex for a stored colour, or null for no colour. */
export function normalizeEventColor(hex: string | null | undefined): string | null {
  if (!hex) return null;
  const up = hex.toUpperCase();
  if (EVENT_COLORS.some((c) => c.hex === up)) return up;
  return LEGACY_COLORS[up] ?? null;
}

export function eventColorKey(hex: string | null | undefined): EventColorKey {
  const n = normalizeEventColor(hex);
  return EVENT_COLORS.find((c) => c.hex === n)?.key ?? "none";
}

/** CSS custom properties for an event colour: --ev-bar, --ev-tint, --ev-on-tint. */
export function eventColorVars(hex: string | null | undefined): Record<string, string> {
  const c = EVENT_COLORS.find((x) => x.hex === normalizeEventColor(hex));
  if (!c)
    return {
      "--ev-bar": "var(--border-hover)",
      "--ev-tint": "var(--surface-2)",
      "--ev-on-tint": "var(--icon-strong)",
    };
  return {
    "--ev-bar": c.bar,
    "--ev-tint": `var(${c.tint})`,
    "--ev-on-tint": `var(--on${c.tint.slice(1)})`,
  };
}

export const DURATION_PRESETS = [15, 30, 45, 60, 90];
export const EXTRA_DURATIONS = [15, 30, 45, 60, 90, 120];
export const BUFFER_OPTIONS = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120];
export const INTERVAL_OPTIONS = [5, 10, 15, 20, 30, 45, 60, 90, 120];
export const MAX_DURATION_OPTIONS = 8;

export type Unit = "minutes" | "hours" | "days";
export const UNIT_MINUTES: Record<Unit, number> = { minutes: 1, hours: 60, days: 1440 };

export type EditorTab = "basics" | "limits" | "form" | "advanced" | "hosts";
export type LocationKind = Location["kind"];
export type TeamSchedulingType = "collective" | "round_robin";

export function splitMinutes(m: number): { value: string; unit: Unit } {
  if (m > 0 && m % 1440 === 0) return { value: String(m / 1440), unit: "days" };
  if (m > 0 && m % 60 === 0) return { value: String(m / 60), unit: "hours" };
  return { value: String(m), unit: "minutes" };
}

/** "Intro call!" → "intro-call" (fits the API slug pattern). */
export function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 63)
    .replace(/-+$/, "");
}

export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Editor state. Free numeric inputs stay strings so fields can be cleared while typing. */
export interface EventForm {
  title: string;
  slug: string;
  slugTouched: boolean;
  description: string;
  color: string | null;
  durationMinutes: number;
  durationOptions: number[];
  locationKind: LocationKind;
  locationUrl: string;
  locationAddress: string;
  scheduleId: string;
  noticeValue: string;
  noticeUnit: Unit;
  windowUnlimited: boolean;
  windowDays: string;
  bufferBefore: number;
  bufferAfter: number;
  slotInterval: number | null;
  maxPerDay: string;
  maxPerWeek: string;
  cancelValue: string;
  cancelUnit: Unit;
  questions: Question[];
  requiresConfirmation: boolean;
  hidden: boolean;
  seatsEnabled: boolean;
  seats: string;
  seatsShowAttendees: boolean;
  guestsCanAddAttendees: boolean;
  recurringEnabled: boolean;
  recurInterval: "week" | "month";
  recurMax: string;
  lockTimezone: boolean;
  lockedTimezone: string;
  redirectEnabled: boolean;
  redirectUrl: string;
  schedulingType: TeamSchedulingType;
  hosts: HostInput[];
}

export function emptyForm(opts: { timezone: string; hostId?: string; team: boolean }): EventForm {
  return {
    title: "",
    slug: "",
    slugTouched: false,
    description: "",
    color: null,
    durationMinutes: 30,
    durationOptions: [],
    locationKind: "video",
    locationUrl: "",
    locationAddress: "",
    scheduleId: "",
    noticeValue: "2",
    noticeUnit: "hours",
    windowUnlimited: false,
    windowDays: "60",
    bufferBefore: 0,
    bufferAfter: 0,
    slotInterval: null,
    maxPerDay: "",
    maxPerWeek: "",
    cancelValue: "0",
    cancelUnit: "hours",
    questions: [],
    requiresConfirmation: false,
    hidden: false,
    seatsEnabled: false,
    seats: "10",
    seatsShowAttendees: false,
    guestsCanAddAttendees: true,
    recurringEnabled: false,
    recurInterval: "week",
    recurMax: "4",
    lockTimezone: false,
    lockedTimezone: opts.timezone,
    redirectEnabled: false,
    redirectUrl: "",
    schedulingType: "collective",
    hosts:
      opts.team && opts.hostId
        ? [{ userId: opts.hostId, role: "fixed", priority: 2, weight: 1 }]
        : [],
  };
}

export function fromEvent(e: EventType, timezone: string): EventForm {
  const notice = splitMinutes(e.minimumNoticeMinutes);
  const cancel = splitMinutes(e.minimumCancelNoticeMinutes);
  return {
    title: e.title,
    slug: e.slug,
    slugTouched: true,
    description: e.description,
    color: normalizeEventColor(e.color),
    durationMinutes: e.durationMinutes,
    durationOptions: [...e.durationOptions].sort((a, b) => a - b),
    locationKind: e.location.kind,
    locationUrl: e.location.kind === "link" ? e.location.url : "",
    locationAddress: e.location.kind === "in_person" ? e.location.address : "",
    scheduleId: e.scheduleId ?? "",
    noticeValue: notice.value,
    noticeUnit: notice.unit === "minutes" && e.minimumNoticeMinutes === 0 ? "hours" : notice.unit,
    windowUnlimited: e.bookingWindowDays === null,
    windowDays: String(e.bookingWindowDays ?? 60),
    bufferBefore: e.bufferBeforeMinutes,
    bufferAfter: e.bufferAfterMinutes,
    slotInterval: e.slotIntervalMinutes,
    maxPerDay: e.maxBookingsPerDay === null ? "" : String(e.maxBookingsPerDay),
    maxPerWeek: e.maxBookingsPerWeek === null ? "" : String(e.maxBookingsPerWeek),
    cancelValue: cancel.value,
    cancelUnit:
      cancel.unit === "minutes" && e.minimumCancelNoticeMinutes === 0 ? "hours" : cancel.unit,
    questions: e.questions.map(copyQuestion),
    requiresConfirmation: e.requiresConfirmation,
    hidden: e.hidden,
    seatsEnabled: e.seatsPerSlot !== null,
    seats: String(e.seatsPerSlot ?? 10),
    seatsShowAttendees: e.seatsShowAttendees,
    guestsCanAddAttendees: e.guestsCanAddAttendees,
    recurringEnabled: e.recurrence !== null,
    recurInterval: e.recurrence?.interval ?? "week",
    recurMax: String(e.recurrence?.maxCount ?? 4),
    lockTimezone: e.lockedTimezone !== null,
    lockedTimezone: e.lockedTimezone ?? timezone,
    redirectEnabled: e.successRedirectUrl !== null,
    redirectUrl: e.successRedirectUrl ?? "",
    schedulingType: e.schedulingType === "round_robin" ? "round_robin" : "collective",
    hosts: e.hosts.map((h) => ({
      userId: h.user.id,
      role: h.role === "pooled" ? "pooled" : "fixed",
      priority: h.priority,
      weight: h.weight,
    })),
  };
}

function copyQuestion(q: Question): Question {
  const out: Question = { id: q.id, type: q.type, label: q.label, required: q.required };
  if (q.placeholder !== undefined) out.placeholder = q.placeholder;
  if (q.options !== undefined) out.options = [...q.options];
  return out;
}

function copyLocation(l: Location): Location {
  switch (l.kind) {
    case "link":
      return { kind: "link", url: l.url };
    case "in_person":
      return { kind: "in_person", address: l.address };
    case "phone":
      return { kind: "phone" };
    default:
      return { kind: l.kind };
  }
}

/** Full request body from a loaded event, for quick edits like hide or show. */
export function inputFromEvent(e: EventType, patch: { hidden?: boolean } = {}): EventTypeInput {
  const input: EventTypeInput = {
    slug: e.slug,
    title: e.title,
    description: e.description,
    color: e.color,
    position: e.position,
    durationMinutes: e.durationMinutes,
    durationOptions: [...e.durationOptions],
    slotIntervalMinutes: e.slotIntervalMinutes,
    bufferBeforeMinutes: e.bufferBeforeMinutes,
    bufferAfterMinutes: e.bufferAfterMinutes,
    minimumNoticeMinutes: e.minimumNoticeMinutes,
    bookingWindowDays: e.bookingWindowDays,
    maxBookingsPerDay: e.maxBookingsPerDay,
    maxBookingsPerWeek: e.maxBookingsPerWeek,
    minimumCancelNoticeMinutes: e.minimumCancelNoticeMinutes,
    seatsPerSlot: e.seatsPerSlot,
    seatsShowAttendees: e.seatsShowAttendees,
    guestsCanAddAttendees: e.guestsCanAddAttendees,
    recurrence: e.recurrence
      ? { interval: e.recurrence.interval, maxCount: e.recurrence.maxCount }
      : null,
    requiresConfirmation: e.requiresConfirmation,
    hidden: patch.hidden ?? e.hidden,
    lockedTimezone: e.lockedTimezone,
    successRedirectUrl: e.successRedirectUrl,
    location: copyLocation(e.location),
    questions: e.questions.map(copyQuestion),
  };
  if (e.teamId) {
    input.schedulingType = e.schedulingType;
  } else {
    input.scheduleId = e.scheduleId;
  }
  return input;
}

export interface FormProblem {
  tab: EditorTab;
  field: string;
  /** i18n key */
  message: string;
}

function intIn(v: string, min: number, max: number): number | null {
  const s = v.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
}

function isUrl(v: string): boolean {
  try {
    const u = new URL(v.trim());
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export function minutesOf(value: string, unit: Unit): number | null {
  const n = intIn(value, 0, 1_000_000);
  return n === null ? null : n * UNIT_MINUTES[unit];
}

/** Checks the form like the API would; the first problem points at its tab. */
export function formProblems(f: EventForm, team: boolean): FormProblem[] {
  const out: FormProblem[] = [];
  const add = (tab: EditorTab, field: string, message: string) => out.push({ tab, field, message });
  if (!f.title.trim()) add("basics", "title", "events.error.title");
  // The URL fills in from the title, so an empty form only asks for the title.
  if (!SLUG_PATTERN.test(f.slug) && (f.title.trim() || f.slug))
    add("basics", "slug", "events.error.slug");
  if (!Number.isInteger(f.durationMinutes) || f.durationMinutes < 5 || f.durationMinutes > 720)
    add("basics", "duration", "events.error.duration");
  if (f.locationKind === "link" && !isUrl(f.locationUrl))
    add("basics", "locationUrl", "events.error.url");
  if (f.locationKind === "in_person" && !f.locationAddress.trim())
    add("basics", "locationAddress", "events.error.address");

  const notice = minutesOf(f.noticeValue, f.noticeUnit);
  if (notice === null || notice > 525600) add("limits", "notice", "events.error.notice");
  if (!f.windowUnlimited && intIn(f.windowDays, 1, 730) === null)
    add("limits", "window", "events.error.window");
  if (f.maxPerDay.trim() && intIn(f.maxPerDay, 1, 1000) === null)
    add("limits", "maxPerDay", "events.error.maxPerDay");
  if (f.maxPerWeek.trim() && intIn(f.maxPerWeek, 1, 5000) === null)
    add("limits", "maxPerWeek", "events.error.maxPerWeek");
  const cancel = minutesOf(f.cancelValue, f.cancelUnit);
  if (cancel === null || cancel > 43200) add("limits", "cancel", "events.error.cancel");

  for (const q of f.questions) {
    if (!q.label.trim()) {
      add("form", "questions", "events.error.questionLabel");
      break;
    }
    if (
      ["select", "radio", "multiselect"].includes(q.type) &&
      !(q.options ?? []).some((o) => o.trim())
    ) {
      add("form", "questions", "events.error.questionOptions");
      break;
    }
  }

  if (f.seatsEnabled && intIn(f.seats, 2, 1000) === null)
    add("advanced", "seats", "events.error.seats");
  if (f.recurringEnabled && intIn(f.recurMax, 2, 52) === null)
    add("advanced", "recurMax", "events.error.recurMax");
  if (f.lockTimezone && !f.lockedTimezone)
    add("advanced", "lockedTimezone", "events.error.timezone");
  if (f.redirectEnabled && !isUrl(f.redirectUrl))
    add("advanced", "redirectUrl", "events.error.url");

  if (team) {
    if (f.hosts.length === 0) add("hosts", "hosts", "events.error.noHosts");
    else if (f.schedulingType === "round_robin" && !f.hosts.some((h) => h.role === "pooled"))
      add("hosts", "hosts", "events.error.noPool");
    if (f.hosts.some((h) => h.weight !== undefined && (h.weight < 1 || h.weight > 100)))
      add("hosts", "hosts", "events.error.weight");
  }
  return out;
}

const toInt = (v: string): number => Number(v.trim());
const optionalInt = (v: string): number | null => (v.trim() ? Number(v.trim()) : null);

/** Request body built field by field (the API rejects unknown properties). Run formProblems first. */
export function buildInput(
  f: EventForm,
  ctx: { teamId: string | null; isCreate: boolean; position?: number },
): EventTypeInput {
  const location: Location =
    f.locationKind === "link"
      ? { kind: "link", url: f.locationUrl.trim() }
      : f.locationKind === "in_person"
        ? { kind: "in_person", address: f.locationAddress.trim() }
        : f.locationKind === "phone"
          ? { kind: "phone" }
          : { kind: f.locationKind };
  const seats = f.seatsEnabled ? toInt(f.seats) : null;
  const input: EventTypeInput = {
    slug: f.slug,
    title: f.title.trim(),
    description: f.description.trim(),
    color: f.color,
    durationMinutes: f.durationMinutes,
    durationOptions: [...new Set(f.durationOptions.filter((d) => d !== f.durationMinutes))]
      .sort((a, b) => a - b)
      .slice(0, MAX_DURATION_OPTIONS),
    slotIntervalMinutes: f.slotInterval,
    bufferBeforeMinutes: f.bufferBefore,
    bufferAfterMinutes: f.bufferAfter,
    minimumNoticeMinutes: minutesOf(f.noticeValue, f.noticeUnit) ?? 0,
    bookingWindowDays: f.windowUnlimited ? null : toInt(f.windowDays),
    maxBookingsPerDay: optionalInt(f.maxPerDay),
    maxBookingsPerWeek: optionalInt(f.maxPerWeek),
    minimumCancelNoticeMinutes: minutesOf(f.cancelValue, f.cancelUnit) ?? 0,
    seatsPerSlot: seats,
    seatsShowAttendees: seats !== null && f.seatsShowAttendees,
    guestsCanAddAttendees: seats === null && f.guestsCanAddAttendees,
    recurrence: f.recurringEnabled
      ? { interval: f.recurInterval, maxCount: toInt(f.recurMax) }
      : null,
    requiresConfirmation: f.requiresConfirmation,
    hidden: f.hidden,
    lockedTimezone: f.lockTimezone ? f.lockedTimezone : null,
    successRedirectUrl: f.redirectEnabled ? f.redirectUrl.trim() : null,
    location,
    questions: f.questions.map((q) => {
      const out = copyQuestion(q);
      if (out.options) out.options = out.options.map((o) => o.trim()).filter(Boolean);
      return out;
    }),
  };
  if (ctx.position !== undefined) input.position = ctx.position;
  if (ctx.teamId) {
    input.schedulingType = f.schedulingType;
    input.hosts = f.hosts.map((h) => {
      const host: HostInput = {
        userId: h.userId,
        role: f.schedulingType === "collective" ? "fixed" : h.role,
      };
      if (h.priority !== undefined) host.priority = h.priority;
      if (h.weight !== undefined) host.weight = h.weight;
      return host;
    });
    if (ctx.isCreate) input.teamId = ctx.teamId;
  } else {
    input.scheduleId = f.scheduleId || null;
  }
  return input;
}

/** Which editor tab an API error most likely belongs to. */
export function tabForApiError(code: string, message: string): EditorTab | null {
  if (code === "slug_taken") return "basics";
  if (code.startsWith("question") || code === "duplicate_question" || code === "reserved_question")
    return "form";
  if (code.startsWith("seats_") || code === "invalid_timezone") return "advanced";
  if (["no_hosts", "no_pool", "host_not_member", "duplicate_host"].includes(code)) return "hosts";
  if (code === "invalid_schedule") return "limits";
  if (code === "invalid_request") {
    const m = message.toLowerCase();
    if (/(slug|title|description|color|duration|location)/.test(m)) return "basics";
    if (/question/.test(m)) return "form";
    if (/(notice|window|buffer|interval|max_?bookings|maxbookings)/.test(m)) return "limits";
    if (/(seats|recurrence|timezone|redirect)/.test(m)) return "advanced";
    if (/host/.test(m)) return "hosts";
  }
  return null;
}

/** The form fields each editor section owns, to mark edited sections in the rail. */
const SECTION_FIELDS: Record<EditorTab, (keyof EventForm)[]> = {
  basics: [
    "title",
    "slug",
    "description",
    "color",
    "durationMinutes",
    "durationOptions",
    "locationKind",
    "locationUrl",
    "locationAddress",
  ],
  limits: [
    "scheduleId",
    "noticeValue",
    "noticeUnit",
    "windowUnlimited",
    "windowDays",
    "bufferBefore",
    "bufferAfter",
    "slotInterval",
    "maxPerDay",
    "maxPerWeek",
    "cancelValue",
    "cancelUnit",
  ],
  form: ["questions"],
  advanced: [
    "requiresConfirmation",
    "seatsEnabled",
    "seats",
    "seatsShowAttendees",
    "guestsCanAddAttendees",
    "recurringEnabled",
    "recurInterval",
    "recurMax",
    "lockTimezone",
    "lockedTimezone",
    "redirectEnabled",
    "redirectUrl",
  ],
  hosts: ["schedulingType", "hosts"],
};

/** Sections whose fields differ from the saved version. */
export function editedSections(form: EventForm, baseline: EventForm): Set<EditorTab> {
  const out = new Set<EditorTab>();
  for (const [tab, fields] of Object.entries(SECTION_FIELDS) as [
    EditorTab,
    (keyof EventForm)[],
  ][]) {
    if (fields.some((f) => JSON.stringify(form[f]) !== JSON.stringify(baseline[f]))) out.add(tab);
  }
  return out;
}

/** How many special behaviours are on (confirmation, seats, recurring, time zone, redirect). */
export function advancedOnCount(f: EventForm): number {
  return [
    f.requiresConfirmation,
    f.seatsEnabled,
    f.recurringEnabled,
    f.lockTimezone,
    f.redirectEnabled,
  ].filter(Boolean).length;
}

/** All lengths a guest can pick, default included, ascending. */
export function allDurations(f: { durationMinutes: number; durationOptions: number[] }): number[] {
  return [...new Set([f.durationMinutes, ...f.durationOptions])]
    .filter((d) => Number.isFinite(d) && d > 0)
    .sort((a, b) => a - b);
}

/**
 * Expected share of round robin bookings when everyone is free: hosts in
 * rotation with the top priority split by weight; lower priorities only step
 * in when those are busy (null share). Mirrors packages/core round-robin.
 */
export function rotationShares(hosts: HostInput[]): Map<string, number | null> {
  const pooled = hosts.filter((h) => h.role === "pooled");
  const out = new Map<string, number | null>();
  if (pooled.length === 0) return out;
  const top = Math.max(...pooled.map((h) => h.priority ?? 2));
  const lead = pooled.filter((h) => (h.priority ?? 2) === top);
  const total = lead.reduce((sum, h) => sum + Math.max(1, h.weight ?? 1), 0);
  for (const h of pooled) {
    out.set(
      h.userId,
      (h.priority ?? 2) === top ? Math.max(1, h.weight ?? 1) / Math.max(1, total) : null,
    );
  }
  return out;
}

/**
 * A host's display name: from the team members, else from the saved event
 * (a host who has since left the team), else the fallback label.
 */
export function hostNamer(
  members: TeamMember[] | undefined,
  saved: ReadonlyMap<string, string> | undefined,
  fallback: string,
): (userId: string) => string {
  return (id) => members?.find((m) => m.user.id === id)?.user.name ?? saved?.get(id) ?? fallback;
}
