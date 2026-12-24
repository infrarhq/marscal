import {
  WEBHOOK_EVENTS,
  type Webhook,
  type WebhookCreated,
  type WebhookDelivery,
  type WebhookEvent,
  type WebhookInput,
} from "@marscal/contracts";
import { DateTime } from "luxon";
import { type ReactNode, useState } from "react";
import { ApiError, api } from "../../api";
import { useDateTime, useT } from "../../i18n";
import { useMe } from "../../session";
import { Icon } from "../icons";
import { apiErrorText, useManagedTeams } from "../teams/util";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  CopyButton,
  Dialog,
  Empty,
  ErrorNote,
  Field,
  Input,
  Inspector,
  KeyValue,
  Segmented,
  Sheet,
  Skeleton,
  Spinner,
  StatStrip,
  StatTile,
  StatusDot,
  ToggleRow,
  useAction,
  useConfirm,
  useCopy,
  useToast,
} from "../ui";
import { OwnerSelect } from "./OwnerSelect";

export const WEBHOOK_ERRORS = {
  private_url: "webhooks.error.privateUrl",
  invalid_url: "webhooks.error.invalidUrl",
};

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/** "https://hooks.acme.eu/marscal/bookings" → host "hooks.acme.eu", path "/marscal/bookings". */
export function splitUrl(value: string): { host: string; path: string } {
  try {
    const u = new URL(value);
    const path = `${u.pathname === "/" ? "" : u.pathname}${u.search}`;
    return { host: u.host, path };
  } catch {
    return { host: value, path: "" };
  }
}

/** Verification example shown next to the signing secret. */
function verificationSnippet(): string {
  return `import { createHmac, timingSafeEqual } from "node:crypto";

// rawBody: the request body exactly as received (Buffer or string).
export function isFromMarscal(rawBody, signatureHeader, secret) {
  const expected = "sha256=" + createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader ?? "");
  return a.length === b.length && timingSafeEqual(a, b);
}

// Express: keep the raw body so the signature can be checked.
app.post("/webhooks/marscal", express.raw({ type: "application/json" }), (req, res) => {
  const ok = isFromMarscal(req.body, req.get("x-marscal-signature"), process.env.MARSCAL_WEBHOOK_SECRET);
  if (!ok) return res.status(401).end();
  const { event, data } = JSON.parse(req.body.toString("utf8"));
  console.log(event, data);
  res.status(204).end();
});`;
}

/** The HMAC explanation and the Node.js example, in a tabbed code panel. */
export function VerifyPanel() {
  const t = useT();
  const code = verificationSnippet();
  return (
    <div className="wh-verify">
      <p className="text-2 small">
        {t("webhooks.verify.body")
          .split(/(x-marscal-signature|sha256=<hex>)/)
          .map((part, i) =>
            i % 2 ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: positional text parts
              <code key={i} className="nowrap">
                {part}
              </code>
            ) : (
              part
            ),
          )}
      </p>
      <div className="wh-code-panel">
        <div className="wh-code-bar">
          <span className="wh-code-tab">{t("webhooks.verify.node")}</span>
          <CopyButton text={code} variant="ghost" />
        </div>
        <pre className="wh-code">{code}</pre>
      </div>
    </div>
  );
}

/** "How to verify": the signature check, reachable from the list at any time. */
export function VerifyDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  return (
    <Dialog
      size="lg"
      icon="shield"
      title={t("webhooks.verify.title")}
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          {t("action.done")}
        </Button>
      }
    >
      <VerifyPanel />
    </Dialog>
  );
}

const EVENT_GROUPS: {
  key: "bookings" | "seats" | "attendees" | "forms";
  events: WebhookEvent[];
}[] = [
  {
    key: "bookings",
    events: [
      "booking.created",
      "booking.rescheduled",
      "booking.cancelled",
      "booking.confirmed",
      "booking.rejected",
    ],
  },
  { key: "seats", events: ["booking.seat_added", "booking.seat_cancelled"] },
  { key: "attendees", events: ["booking.attendee_added", "booking.attendee_removed"] },
  { key: "forms", events: ["routing_form.submitted"] },
];

function EventChecklist({
  value,
  onChange,
  invalid,
}: {
  value: WebhookEvent[];
  onChange: (events: WebhookEvent[]) => void;
  invalid: boolean;
}) {
  const t = useT();
  const all = value.length === WEBHOOK_EVENTS.length;
  return (
    <fieldset className="wh-events-field" aria-labelledby="wh-events-label">
      <div className="wh-events-head">
        <span className="field-label" id="wh-events-label">
          {t("webhooks.field.events")}
        </span>
        <button
          type="button"
          className="link-btn small"
          onClick={() => onChange(all ? [] : [...WEBHOOK_EVENTS])}
        >
          {all ? t("webhooks.events.clear") : t("webhooks.events.all")}
        </button>
      </div>
      {invalid && (
        <span className="field-error">
          <Icon name="alertCircle" size={14} />
          <span>{t("webhooks.field.eventsRequired")}</span>
        </span>
      )}
      {EVENT_GROUPS.map((g) => (
        <div key={g.key} className="wh-event-group">
          <span className="overline">{t(`webhooks.group.${g.key}`)}</span>
          {g.events.map((ev) => (
            <Checkbox
              key={ev}
              checked={value.includes(ev)}
              onChange={(on) =>
                onChange(
                  on
                    ? WEBHOOK_EVENTS.filter((x) => x === ev || value.includes(x))
                    : value.filter((x) => x !== ev),
                )
              }
              label={
                <span className="wh-event-label">
                  <span>{t(`webhooks.event.${ev}`)}</span>
                  <code className="wh-event-id">{ev}</code>
                </span>
              }
            />
          ))}
        </div>
      ))}
    </fieldset>
  );
}

/** What one request looks like, for the event picked first. */
function RequestPreview({ url, event }: { url: string; event: WebhookEvent | undefined }) {
  const t = useT();
  const target = splitUrl(
    isHttpUrl(url.trim()) ? url.trim() : "https://example.com/webhooks/marscal",
  );
  const name = event ?? "booking.created";
  const code = `POST ${target.path || "/"}
host: ${target.host}
content-type: application/json
x-marscal-event: ${name}
x-marscal-signature: sha256=…

{
  "event": "${name}",
  "createdAt": "…",
  "data": { … }
}`;
  return (
    <aside className="wh-request" aria-labelledby="wh-request-title">
      <span id="wh-request-title" className="overline">
        {t("webhooks.request.title")}
      </span>
      <pre className="wh-code">{code}</pre>
      <p className="muted xsmall">{t("webhooks.request.note")}</p>
    </aside>
  );
}

/** Create or edit a webhook. Creating hands the new webhook and its secret to `onCreated`. */
export function WebhookDialog({
  webhook,
  onClose,
  onSaved,
  onCreated,
}: {
  webhook: Webhook | null;
  onClose: () => void;
  onSaved: (hook: Webhook) => void;
  onCreated: (hook: WebhookCreated) => void;
}) {
  const t = useT();
  const managedTeams = useManagedTeams();
  const [url, setUrl] = useState(webhook?.url ?? "");
  const [events, setEvents] = useState<WebhookEvent[]>(
    webhook?.events ?? ["booking.created", "booking.rescheduled", "booking.cancelled"],
  );
  const [active, setActive] = useState(webhook?.active ?? true);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const { busy, error, run, setError } = useAction();

  const trimmed = url.trim();
  const urlValid = isHttpUrl(trimmed);
  const valid = urlValid && events.length > 0;
  const urlApiError =
    error instanceof ApiError && error.code in WEBHOOK_ERRORS
      ? apiErrorText(t, error, WEBHOOK_ERRORS)
      : null;
  const insecure = urlValid && trimmed.startsWith("http:");

  const submit = async () => {
    setTouched(true);
    if (!valid) return;
    const body: WebhookInput = { url: trimmed, events, active };
    if (webhook) {
      const saved = await run(() => api.updateWebhook(webhook.id, body));
      if (saved) onSaved(saved);
    } else {
      const created = await run(() => api.createWebhook({ ...body, teamId }));
      if (created) onCreated(created);
    }
  };

  return (
    // Composing gets the overlay sheet, like the workflow composer.
    <Sheet
      wide
      title={webhook ? t("webhooks.edit") : t("webhooks.new")}
      description={webhook ? undefined : t("webhooks.createDescription")}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button type="submit" form="webhook-form" variant="primary" loading={busy}>
            {busy ? t("action.saving") : webhook ? t("action.save") : t("webhooks.create")}
          </Button>
        </>
      }
    >
      <div className="wh-form-grid">
        <form
          id="webhook-form"
          className="wh-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {error && !urlApiError ? <Alert tone="danger">{apiErrorText(t, error)}</Alert> : null}
          {!webhook &&
            managedTeams.length > 0 &&
            (managedTeams.length <= 2 ? (
              <div className="field">
                <span className="field-label">{t("webhooks.field.owner")}</span>
                <Segmented
                  label={t("webhooks.field.owner")}
                  value={teamId ?? ""}
                  onChange={(v) => setTeamId(v || null)}
                  options={[
                    { value: "", label: t("webhooks.scope.personal") },
                    ...managedTeams.map((team) => ({ value: team.id, label: team.name })),
                  ]}
                />
                <span className="hint">{t("webhooks.field.scopeHint")}</span>
              </div>
            ) : (
              <OwnerSelect
                value={teamId}
                teams={managedTeams}
                hint={t("webhooks.field.scopeHint")}
                onChange={setTeamId}
              />
            ))}
          <Field
            label={t("webhooks.field.url")}
            error={
              urlApiError ?? (touched && !urlValid ? t("webhooks.error.invalidUrl") : undefined)
            }
            hint={insecure ? t("webhooks.field.urlHttp") : t("webhooks.field.urlHint")}
          >
            <Input
              type="url"
              value={url}
              inputMode="url"
              placeholder="https://example.com/webhooks/marscal"
              autoFocus
              suffix={
                urlValid ? (
                  <span
                    className={insecure ? "wh-url-state warning" : "wh-url-state"}
                    title={insecure ? t("webhooks.field.urlHttp") : t("webhooks.field.urlSecure")}
                  >
                    <Icon name={insecure ? "alert" : "lock"} size={14} />
                  </span>
                ) : undefined
              }
              onChange={(e) => {
                setUrl(e.target.value);
                if (urlApiError) setError(null);
              }}
            />
          </Field>
          <EventChecklist
            value={events}
            onChange={setEvents}
            invalid={touched && events.length === 0}
          />
          {webhook && (
            <ToggleRow
              title={t("webhooks.field.active")}
              description={t("webhooks.field.activeHint")}
              checked={active}
              onChange={setActive}
            />
          )}
        </form>
        <RequestPreview url={url} event={events[0]} />
      </div>
    </Sheet>
  );
}

/**
 * The signing secret, shown once. Done unlocks after copying the secret or
 * confirming it was stored; closing earlier asks first.
 */
export function SecretReveal({
  webhook,
  onClose,
}: {
  webhook: WebhookCreated;
  onClose: () => void;
}) {
  const t = useT();
  const confirm = useConfirm();
  const [copied, copy] = useCopy();
  const [hasCopied, setHasCopied] = useState(false);
  const [stored, setStored] = useState(false);
  const acknowledged = hasCopied || stored;
  const { host, path } = splitUrl(webhook.url);

  const requestClose = async () => {
    if (
      !acknowledged &&
      !(await confirm({
        title: t("webhooks.secret.closeTitle"),
        message: t("webhooks.secret.closeBody"),
        confirmLabel: t("webhooks.secret.closeConfirm"),
      }))
    )
      return;
    onClose();
  };

  return (
    <Dialog
      size="lg"
      icon="check"
      tone="success"
      title={t("webhooks.secret.title")}
      description={
        <span className="mono small">
          {host}
          <span className="muted">{path}</span>
        </span>
      }
      label={t("webhooks.secret.title")}
      onClose={() => void requestClose()}
      footerStart={
        acknowledged ? null : <span className="muted small">{t("webhooks.secret.gate")}</span>
      }
      footer={
        <Button variant="primary" disabled={!acknowledged} onClick={onClose}>
          {t("action.done")}
        </Button>
      }
    >
      <div className="wh-reveal">
        <div className="stack-sm">
          <span className="field-label">{t("webhooks.secret.label")}</span>
          <div className="wh-secret">
            <code>{webhook.secret}</code>
            <Button
              size="sm"
              icon={copied ? "check" : "copy"}
              onClick={async () => {
                if (await copy(webhook.secret)) setHasCopied(true);
              }}
            >
              {copied ? t("action.copied") : t("webhooks.secret.copy")}
            </Button>
          </div>
          <p className="wh-secret-note">
            <Icon name="alert" size={14} />
            {t("webhooks.secret.once")}
          </p>
          <Checkbox checked={stored} onChange={setStored} label={t("webhooks.secret.stored")} />
        </div>
        <details className="wh-details" open>
          <summary>
            <Icon name="chevronRight" size={14} />
            {t("webhooks.verify.title")}
          </summary>
          <VerifyPanel />
        </details>
      </div>
    </Dialog>
  );
}

// ── Health and deliveries ───────────────────────────────────────────────────

export interface DeliveriesState {
  data?: WebhookDelivery[];
  error?: unknown;
  loading: boolean;
}

export type HealthKind = "healthy" | "failing" | "paused" | "none";
export interface Health {
  kind: HealthKind;
  failed: number;
  total: number;
  last: WebhookDelivery | null;
}

/** Health from the latest deliveries; null while they are unknown. */
export function healthOf(hook: Webhook, deliveries: WebhookDelivery[] | undefined): Health | null {
  if (!deliveries) return hook.active ? null : { kind: "paused", failed: 0, total: 0, last: null };
  const recent = deliveries.slice(0, 10);
  const last = deliveries[0] ?? null;
  const failed = recent.filter((d) => !d.success).length;
  const kind: HealthKind = !hook.active
    ? "paused"
    : !last
      ? "none"
      : last.success
        ? "healthy"
        : "failing";
  return { kind, failed, total: recent.length, last };
}

export function HealthLabel({ health }: { health: Health }) {
  const t = useT();
  if (health.kind === "failing")
    return (
      <span className="wh-health">
        <Badge tone="danger" dot>
          {t("webhooks.health.failing")}
        </Badge>
        <span className="wh-health-note">
          {t("webhooks.health.failedOf", { count: health.failed, total: health.total })}
        </span>
      </span>
    );
  return (
    <span className={`wh-health ${health.kind}`}>
      <StatusDot tone={health.kind === "healthy" ? "success" : "neutral"}>
        {t(`webhooks.health.${health.kind}`)}
      </StatusDot>
    </span>
  );
}

function formatMs(t: ReturnType<typeof useT>, ms: number): string {
  return ms >= 10000
    ? t("webhooks.deliveries.seconds", { s: Math.round(ms / 1000) })
    : t("webhooks.deliveries.duration", { ms });
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] ?? null) : Math.round(((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2);
}

function DeliveryRow({
  delivery: d,
  url,
  open,
  onToggle,
}: {
  delivery: WebhookDelivery;
  url: string;
  open: boolean;
  onToggle: () => void;
}) {
  const t = useT();
  const me = useMe();
  const dt = useDateTime();
  const at = dt(d.createdAt, me.timezone);
  const time = at.toFormat(me.timeFormat === 12 ? "h:mm:ss a" : "HH:mm:ss");
  const full = at.toFormat(
    me.timeFormat === 12 ? "cccc d LLLL yyyy, h:mm:ss a" : "cccc d LLLL yyyy, HH:mm:ss",
  );
  /** "HTTP 503" only repeats the status code; real errors (timeouts, DNS) are worth showing. */
  const error = d.error && d.error !== `HTTP ${d.statusCode}` ? d.error : null;
  const target = splitUrl(url);
  const request = `POST ${target.path || "/"}
host: ${target.host}
content-type: application/json
x-marscal-event: ${d.event}
x-marscal-signature: sha256=…

{
  "event": "${d.event}",
  "createdAt": "…",
  "data": ${d.event === "ping" ? "{}" : "{ … }"}
}`;
  return (
    <div className={`wh-log-item${open ? " open" : ""}${d.success ? "" : " failed"}`}>
      <button
        type="button"
        className="wh-log-row"
        aria-expanded={open}
        aria-label={`${d.statusCode ?? t("webhooks.deliveries.noStatus")} ${d.event} ${time}. ${
          open ? t("webhooks.detail.hide") : t("webhooks.detail.show")
        }`}
        onClick={onToggle}
      >
        <span className={`wh-code-cell ${d.success ? "success" : "danger"}`}>
          <span className="status-dot" aria-hidden="true" />
          <span
            className="truncate"
            title={d.statusCode ? undefined : t("webhooks.deliveries.noStatus")}
          >
            {d.statusCode ?? t("webhooks.deliveries.noStatusShort")}
          </span>
        </span>
        <span className="wh-event-cell truncate">{d.event}</span>
        <span className="wh-time-cell" title={full}>
          {time}
        </span>
        <span className="wh-dur-cell">
          {d.durationMs !== null ? formatMs(t, d.durationMs) : ""}
        </span>
        <Icon name={open ? "chevronUp" : "chevronDown"} size={14} />
      </button>
      {!open && error && <p className="wh-log-error truncate">{error}</p>}
      {open && (
        <div className="wh-log-detail">
          {error && (
            <div className="wh-log-error-full">
              <span>{error}</span>
              <CopyButton text={error} iconOnly label={t("webhooks.detail.copyError")} />
            </div>
          )}
          <KeyValue
            items={[
              { label: t("webhooks.detail.sentAt"), value: full },
              {
                label: t("webhooks.detail.response"),
                value: d.statusCode ?? t("webhooks.deliveries.noStatus"),
              },
              ...(d.durationMs !== null
                ? [{ label: t("webhooks.detail.duration"), value: formatMs(t, d.durationMs) }]
                : []),
              { label: t("webhooks.detail.id"), value: <span className="mono">{d.id}</span> },
            ]}
          />
          <div className="stack-sm">
            <span className="overline">{t("webhooks.detail.request")}</span>
            <pre className="wh-code">{request}</pre>
            <p className="muted xsmall">{t("webhooks.detail.bodyNote")}</p>
          </div>
          {!d.success && (
            <p className="muted xsmall">
              {d.event === "ping" ? t("webhooks.detail.pingNoRetry") : t("webhooks.detail.retried")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

type Filter = "all" | "delivered" | "failed";

/** The delivery log of one webhook, docked next to the list. */
export function DeliveriesInspector({
  webhook,
  state,
  pinging,
  waiting,
  position,
  onPrevious,
  onNext,
  onReload,
  onPing,
  onClose,
}: {
  webhook: Webhook;
  state: DeliveriesState | undefined;
  pinging: boolean;
  /** A test was sent and its delivery has not shown up yet. */
  waiting: boolean;
  position?: { index: number; total: number };
  onPrevious?: () => void;
  onNext?: () => void;
  onReload: () => void;
  onPing: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const me = useMe();
  const dt = useDateTime();
  const [filter, setFilter] = useState<Filter>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const { host, path } = splitUrl(webhook.url);
  const paused = !webhook.active;
  const data = state?.data;
  const delivered = data?.filter((d) => d.success).length ?? 0;
  const failed = (data?.length ?? 0) - delivered;
  const med = median((data ?? []).map((d) => d.durationMs).filter((v): v is number => v !== null));
  const recent = (data ?? []).slice(0, 5);
  const allFailing = recent.length >= 2 && recent.every((d) => !d.success);
  const shown = (data ?? []).filter((d) =>
    filter === "all" ? true : filter === "delivered" ? d.success : !d.success,
  );

  const today = DateTime.now().setZone(me.timezone);
  const dayLabel = (iso: string) => {
    const d = dt(iso, me.timezone);
    const date = d.toFormat("cccc d LLLL");
    if (d.hasSame(today, "day")) return `${t("webhooks.deliveries.today")} · ${date}`;
    if (d.hasSame(today.minus({ days: 1 }), "day"))
      return `${t("webhooks.deliveries.yesterday")} · ${date}`;
    return d.toFormat("cccc d LLLL yyyy");
  };
  const days: { label: string; items: WebhookDelivery[] }[] = [];
  for (const d of shown) {
    const label = dayLabel(d.createdAt);
    const last = days[days.length - 1];
    if (last && last.label === label) last.items.push(d);
    else days.push({ label, items: [d] });
  }

  let body: ReactNode;
  if (!data && (state?.loading ?? true)) {
    body = (
      <div className="stack" aria-busy="true">
        <Skeleton height={88} radius={12} />
        <Skeleton height={16} />
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} height={28} />
        ))}
      </div>
    );
  } else if (!data) {
    body = (
      <ErrorNote
        error={state?.error}
        title={t("webhooks.deliveries.loadError")}
        onRetry={onReload}
      />
    );
  } else if (data.length === 0 && !waiting) {
    body = (
      <Empty
        icon="webhook"
        compact
        title={t("webhooks.deliveries.empty")}
        action={
          <Button
            icon="zap"
            loading={pinging}
            disabled={paused}
            title={paused ? t("webhooks.test.pausedReason") : undefined}
            onClick={onPing}
          >
            {t("action.test")}
          </Button>
        }
      >
        {paused ? t("webhooks.test.pausedReason") : t("webhooks.deliveries.emptyBody")}
      </Empty>
    );
  } else {
    body = (
      <>
        {data.length > 0 && (
          <>
            <StatStrip columns={3}>
              <StatTile
                label={t("webhooks.stats.delivered")}
                value={delivered}
                unit={t("webhooks.stats.of", { total: data.length })}
              />
              <StatTile label={t("webhooks.stats.failed")} value={failed} />
              <StatTile
                label={t("webhooks.stats.median")}
                value={med}
                unit={med === null ? undefined : t("webhooks.stats.ms")}
              />
            </StatStrip>
            <div className="wh-spark">
              <div
                className="wh-spark-cells"
                role="img"
                aria-label={t("webhooks.spark.label", { delivered, failed })}
              >
                {[...data].reverse().map((d) => (
                  <span
                    key={d.id}
                    className={d.success ? "ok" : "fail"}
                    title={`${d.statusCode ?? t("webhooks.deliveries.noStatus")} · ${d.event}`}
                  />
                ))}
              </div>
              <div className="wh-spark-legend">
                <span>{t("webhooks.spark.legend", { count: data.length })}</span>
                <span>{t("webhooks.spark.newest")}</span>
              </div>
            </div>
            {allFailing && <Alert tone="danger">{t("webhooks.deliveries.allFailing")}</Alert>}
          </>
        )}
        <div className="wh-log-tools">
          <Segmented
            size="sm"
            label={t("webhooks.filter.label")}
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: t("webhooks.filter.all") },
              { value: "delivered", label: t("webhooks.filter.delivered"), count: delivered },
              { value: "failed", label: t("webhooks.filter.failed"), count: failed },
            ]}
          />
          <Button
            size="sm"
            variant="ghost"
            icon="refresh"
            loading={state?.loading}
            onClick={onReload}
          >
            {t("action.refresh")}
          </Button>
        </div>
        <div className="wh-log">
          {waiting && (
            <div className="wh-log-item pending">
              <div className="wh-log-row static">
                <span className="wh-code-cell">
                  <Spinner label={t("webhooks.deliveries.waiting")} />
                </span>
                <span className="wh-event-cell">ping</span>
                <span className="wh-pending-text truncate">{t("webhooks.deliveries.waiting")}</span>
              </div>
            </div>
          )}
          {shown.length === 0 && data.length > 0 ? (
            <Empty kind="filtered">
              {filter === "failed"
                ? t("webhooks.deliveries.noFailed", { count: data.length })
                : t("webhooks.deliveries.noDelivered", { count: data.length })}
            </Empty>
          ) : (
            days.map((day) => (
              <div key={day.label} className="wh-log-day">
                <span className="wh-log-day-label">{day.label}</span>
                {day.items.map((d) => (
                  <DeliveryRow
                    key={d.id}
                    delivery={d}
                    url={webhook.url}
                    open={openId === d.id}
                    onToggle={() => setOpenId((cur) => (cur === d.id ? null : d.id))}
                  />
                ))}
              </div>
            ))
          )}
        </div>
      </>
    );
  }

  return (
    <Inspector
      label={`${t("webhooks.deliveries.title")}: ${webhook.url}`}
      title={t("webhooks.deliveries.title")}
      onClose={onClose}
      position={position}
      onPrevious={onPrevious}
      onNext={onNext}
      headerActions={
        <Button
          size="sm"
          icon="zap"
          loading={pinging}
          disabled={paused}
          title={paused ? t("webhooks.test.pausedReason") : undefined}
          onClick={onPing}
        >
          {t("action.test")}
        </Button>
      }
    >
      <div className="wh-inspector">
        <div className="wh-inspector-head">
          {/* The endpoint gets the full body width; beside the header controls it would be cut. */}
          <p className="wh-inspector-url mono small truncate" title={webhook.url}>
            {host}
            <span className="muted">{path}</span>
          </p>
          <p className="muted xsmall">{t("webhooks.deliveries.description")}</p>
          {paused && !(data && data.length === 0 && !waiting) && (
            <p className="wh-paused-note">
              <Icon name="info" size={14} />
              {t("webhooks.deliveries.pausedNote")}
            </p>
          )}
        </div>
        {body}
      </div>
    </Inspector>
  );
}

export function useWebhookPing() {
  const t = useT();
  const toast = useToast();
  return async (hook: Webhook): Promise<boolean> => {
    try {
      await api.pingWebhook(hook.id);
      toast(t("webhooks.pinged"), "success");
      return true;
    } catch (err) {
      toast(apiErrorText(t, err), "danger");
      return false;
    }
  };
}
