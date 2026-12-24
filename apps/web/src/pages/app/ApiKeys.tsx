import type { ApiKey, ApiKeyCreated, ApiKeyInput } from "@marscal/contracts";
import { DateTime } from "luxon";
import { useId, useState } from "react";
import { api } from "../../api";
import { Icon } from "../../components/icons";
import "../../components/public/embed-admin.css";
import { apiErrorText, useRelative } from "../../components/teams/util";
import {
  Alert,
  Badge,
  Button,
  CopyButton,
  Dialog,
  Empty,
  ErrorNote,
  Field,
  Input,
  OverflowMenu,
  PageChrome,
  Segmented,
  Skeleton,
  StatusDot,
  useAction,
  useConfirm,
  useCopy,
  useLoad,
  useToast,
} from "../../components/ui";
import { useDateTime, useT } from "../../i18n";
import { useMe } from "../../session";

const EXPIRY_OPTIONS = ["30", "90", "365", "never"] as const;
type Expiry = (typeof EXPIRY_OPTIONS)[number];
const DOCS_URL = "/api/docs";
/** Keys that expire within this many days are flagged. */
const SOON_DAYS = 7;

function isExpired(key: ApiKey): boolean {
  return Boolean(key.expiresAt && DateTime.fromISO(key.expiresAt) < DateTime.now());
}

function DocsLink({ className }: { className?: string }) {
  const t = useT();
  return (
    <a href={DOCS_URL} target="_blank" rel="noreferrer" className={className}>
      {t("apikeys.docs")}
      <Icon name="external" size={14} />
    </a>
  );
}

/** Step 1: name and expiry. Step 2 (RevealKey) shows the secret once. */
function CreateKeyDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const t = useT();
  const me = useMe();
  const dt = useDateTime();
  const expiryLabelId = useId();
  const [name, setName] = useState("");
  const [expiry, setExpiry] = useState<Expiry>("90");
  const [touched, setTouched] = useState(false);
  const [created, setCreated] = useState<ApiKeyCreated | null>(null);
  const { busy, error, run } = useAction();

  const nameMissing = touched && !name.trim();

  const submit = async () => {
    setTouched(true);
    if (!name.trim()) return;
    const body: ApiKeyInput = {
      name: name.trim(),
      expiresInDays: expiry === "never" ? null : Number(expiry),
    };
    const key = await run(() => api.createApiKey(body));
    if (key) {
      setCreated(key);
      onCreated();
    }
  };

  if (created) return <RevealKey created={created} onClose={onClose} />;

  const expiresOn =
    expiry === "never"
      ? null
      : dt(
          DateTime.now()
            .plus({ days: Number(expiry) })
            .toISO() ?? "",
          me.timezone,
        ).toLocaleString(DateTime.DATE_MED);

  return (
    <Dialog
      title={t("apikeys.new")}
      description={t("apikeys.createDescription")}
      onClose={onClose}
      busy={busy}
      footerStart={<span className="ak-step">{t("apikeys.step", { n: 1, total: 2 })}</span>}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button type="submit" form="api-key-form" variant="primary" loading={busy}>
            {busy ? t("apikeys.creating") : t("apikeys.create")}
          </Button>
        </>
      }
    >
      <form
        id="api-key-form"
        className="ak-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {error ? <Alert tone="danger">{apiErrorText(t, error)}</Alert> : null}
        <Field
          label={t("apikeys.field.name")}
          error={nameMissing ? t("apikeys.field.nameRequired") : undefined}
          hint={t("apikeys.field.nameHint")}
        >
          <Input
            value={name}
            maxLength={100}
            placeholder={t("apikeys.field.namePlaceholder")}
            data-autofocus
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <div className="field">
          <span className="field-label" id={expiryLabelId}>
            {t("apikeys.field.expiry")}
          </span>
          <Segmented
            className="ak-expiry"
            value={expiry}
            onChange={setExpiry}
            label={t("apikeys.field.expiry")}
            options={EXPIRY_OPTIONS.map((o) => ({ value: o, label: t(`apikeys.expiry.${o}`) }))}
          />
          {expiresOn ? (
            <span className="hint">{t("apikeys.expiresOn", { date: expiresOn })}</span>
          ) : (
            <span className="ak-warn">
              <Icon name="alert" size={14} />
              {t("apikeys.field.expiryHint")}
            </span>
          )}
        </div>
        <p className="ak-power">
          <Icon name="lock" size={14} />
          <span>{t("apikeys.power")}</span>
        </p>
      </form>
    </Dialog>
  );
}

/** The new secret, shown once, with a guard against closing before copying. */
function RevealKey({ created, onClose }: { created: ApiKeyCreated; onClose: () => void }) {
  const t = useT();
  const [copied, copy] = useCopy();
  const [copiedOnce, setCopiedOnce] = useState(false);
  const [guard, setGuard] = useState(false);
  const curl = `curl -H "Authorization: Bearer ${created.key}" \\\n  ${window.location.origin}/api/bookings`;

  const copyKey = async () => {
    if (await copy(created.key)) {
      setCopiedOnce(true);
      setGuard(false);
      return true;
    }
    return false;
  };
  const requestClose = () => {
    if (copiedOnce) onClose();
    else setGuard(true);
  };

  return (
    <Dialog
      icon="check"
      tone="success"
      title={t("apikeys.created.title")}
      description={t("apikeys.created.description", { name: created.name })}
      onClose={requestClose}
      footerStart={
        guard ? (
          <span className="ak-guard" role="alert">
            <Icon name="alert" size={14} />
            <span>{t("apikeys.guard")}</span>
          </span>
        ) : (
          <span className="ak-step">{t("apikeys.step", { n: 2, total: 2 })}</span>
        )
      }
      footer={
        guard ? (
          // One group, so the two ways out wrap together under the warning.
          <div className="ak-guard-actions">
            <Button onClick={onClose}>{t("apikeys.guard.close")}</Button>
            <Button
              variant="primary"
              icon="copy"
              onClick={async () => {
                if (await copyKey()) onClose();
              }}
            >
              {t("apikeys.guard.copyClose")}
            </Button>
          </div>
        ) : (
          <Button variant="primary" onClick={requestClose}>
            {t("action.done")}
          </Button>
        )
      }
    >
      <div className="ak-reveal">
        <div className={`ak-slab${copiedOnce ? " copied" : ""}`}>
          <span className="ak-slab-label">{t("apikeys.created.label")}</span>
          <div className="ak-slab-row">
            <code className="ak-secret">{created.key}</code>
            <Button
              size="sm"
              icon={copied ? "check" : "copy"}
              onClick={() => void copyKey()}
              aria-live="polite"
            >
              {copied ? t("action.copied") : t("apikeys.copyKey")}
            </Button>
          </div>
        </div>
        <p className="ak-once">
          <Icon name={copiedOnce ? "checkCircle" : "eyeOff"} size={14} />
          <span>{copiedOnce ? t("apikeys.created.copied") : t("apikeys.created.once")}</span>
        </p>
        <details className="ak-try" open>
          <summary>
            <Icon name="chevronRight" size={14} />
            {t("apikeys.created.tryTitle")}
            <span className="ak-try-hint">{t("apikeys.created.tryBody")}</span>
          </summary>
          <div className="ak-curl">
            <pre className="code">{curl}</pre>
            <span className="ak-curl-copy">
              <CopyButton text={curl} iconOnly label={t("apikeys.copyCurl")} />
            </span>
          </div>
        </details>
      </div>
    </Dialog>
  );
}

function KeyRow({
  apiKey,
  deleting,
  onDelete,
}: {
  apiKey: ApiKey;
  deleting: boolean;
  onDelete: (key: ApiKey) => void;
}) {
  const t = useT();
  const me = useMe();
  const dt = useDateTime();
  const relative = useRelative();
  const full = (iso: string) => dt(iso, me.timezone).toLocaleString(DateTime.DATETIME_MED);
  const day = (iso: string) => dt(iso, me.timezone).toLocaleString(DateTime.DATE_MED);
  const expired = isExpired(apiKey);
  const soon =
    !expired &&
    apiKey.expiresAt !== null &&
    DateTime.fromISO(apiKey.expiresAt).diffNow("days").days < SOON_DAYS;

  const status = expired ? (
    <StatusDot tone="neutral">{t("apikeys.status.expired")}</StatusDot>
  ) : soon ? (
    <Badge tone="warning" dot>
      {t("apikeys.status.soon")}
    </Badge>
  ) : (
    <StatusDot tone="success">{t("apikeys.status.active")}</StatusDot>
  );

  return (
    <li className={`ak-row${expired ? " expired" : ""}${deleting ? " deleting" : ""}`}>
      <div className="ak-name">
        <span className="icon-tile" aria-hidden="true">
          <Icon name="key" size={16} />
        </span>
        <div className="ak-name-text">
          <span className="ak-title" title={apiKey.name}>
            {apiKey.name}
          </span>
          <code className="ak-prefix">{apiKey.prefix}…</code>
        </div>
      </div>
      <div className="ak-cell ak-status">
        <span className="ak-cell-label">{t("apikeys.col.status")}</span>
        {status}
      </div>
      <div className="ak-cell">
        <span className="ak-cell-label">{t("apikeys.col.lastUsed")}</span>
        {apiKey.lastUsedAt ? (
          <span title={full(apiKey.lastUsedAt)}>{relative(apiKey.lastUsedAt)}</span>
        ) : (
          <span className="muted">{t("apikeys.neverUsed")}</span>
        )}
      </div>
      <div className="ak-cell">
        <span className="ak-cell-label">{t("apikeys.col.expires")}</span>
        {apiKey.expiresAt ? (
          <span title={day(apiKey.expiresAt)}>
            {expired ? day(apiKey.expiresAt) : relative(apiKey.expiresAt)}
          </span>
        ) : (
          <span className="muted">{t("apikeys.neverExpires")}</span>
        )}
      </div>
      <div className="ak-cell">
        <span className="ak-cell-label">{t("apikeys.col.created")}</span>
        <span title={full(apiKey.createdAt)}>{relative(apiKey.createdAt)}</span>
      </div>
      <div className="ak-actions">
        <OverflowMenu
          label={t("apikeys.actionsFor", { name: apiKey.name })}
          items={[
            {
              label: t("apikeys.deleteConfirm"),
              icon: "trash",
              danger: true,
              onSelect: () => onDelete(apiKey),
            },
          ]}
        />
      </div>
    </li>
  );
}

function TableHead() {
  const t = useT();
  return (
    <div className="ak-head" aria-hidden="true">
      <span>{t("apikeys.col.name")}</span>
      <span>{t("apikeys.col.status")}</span>
      <span>{t("apikeys.col.lastUsed")}</span>
      <span>{t("apikeys.col.expires")}</span>
      <span>{t("apikeys.col.created")}</span>
      <span />
    </div>
  );
}

function LoadingTable() {
  const t = useT();
  return (
    <div className="ak-table" aria-busy="true">
      <span className="sr-only" role="status">
        {t("state.loading")}
      </span>
      <TableHead />
      <ul className="ak-list">
        {[0, 1, 2].map((i) => (
          <li key={i} className="ak-row">
            <div className="ak-name">
              <Skeleton width={32} height={32} radius={8} />
              <div className="ak-name-text">
                <Skeleton width={`${70 - i * 12}%`} height={14} />
                <Skeleton width={84} height={12} />
              </div>
            </div>
            <div className="ak-cell">
              <Skeleton width={64} height={12} />
            </div>
            <div className="ak-cell">
              <Skeleton width={80} height={12} />
            </div>
            <div className="ak-cell">
              <Skeleton width={72} height={12} />
            </div>
            <div className="ak-cell">
              <Skeleton width={72} height={12} />
            </div>
            <div className="ak-actions" />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ApiKeysPage() {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const relative = useRelative();
  const { data, error, loading, reload, setData } = useLoad(() => api.apiKeys());
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const remove = async (key: ApiKey) => {
    const ok = await confirm({
      title: t("apikeys.deleteTitle", { name: key.name }),
      message: key.lastUsedAt
        ? t("apikeys.delete.lastUsed", { when: relative(key.lastUsedAt) })
        : t("apikeys.delete.neverUsed"),
      consequences: [
        { icon: "zap", text: t("apikeys.delete.stops") },
        { icon: "info", text: t("apikeys.delete.final") },
      ],
      confirmLabel: t("apikeys.deleteConfirm"),
    });
    if (!ok) return;
    setDeleting(key.id);
    try {
      await api.deleteApiKey(key.id);
      setData((list) => list?.filter((x) => x.id !== key.id));
      toast(t("apikeys.deleted"), "success");
    } catch (err) {
      toast(apiErrorText(t, err), "danger");
    } finally {
      setDeleting(null);
    }
  };

  const empty = data !== undefined && data.length === 0;
  const active = (data ?? []).filter((k) => !isExpired(k));
  const expired = (data ?? []).filter(isExpired);

  return (
    <>
      <PageChrome />
      <div className="ak-page">
        {/* Same section head as Webhooks: the settings tabs own the page title. */}
        <div className="ak-section-head">
          <div>
            <h2>{t("nav.apiKeys")}</h2>
            <p className="muted small">{t("apikeys.subtitle")}</p>
          </div>
          {!empty && (
            <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
              {t("apikeys.new")}
            </Button>
          )}
        </div>
        <div className="ak-strip">
          <span className="icon-tile azure" aria-hidden="true">
            <Icon name="code" size={16} />
          </span>
          <p>
            <span className="strong">{t("apikeys.strip.title")}</span>{" "}
            <span className="text-2">{t("apikeys.strip.body")}</span>
          </p>
          <DocsLink className="ak-docs" />
        </div>

        {/* A refresh (after creating a key) failed: keep the list and say so. */}
        {error && data ? (
          <ErrorNote error={error} onRetry={() => void reload()} title={t("apikeys.loadError")} />
        ) : null}

        {loading && !data ? (
          <LoadingTable />
        ) : error && !data ? (
          <ErrorNote error={error} onRetry={() => void reload()} title={t("apikeys.loadError")} />
        ) : empty ? (
          <div className="ak-empty">
            <Empty
              icon="key"
              title={t("apikeys.empty.title")}
              action={
                <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
                  {t("apikeys.new")}
                </Button>
              }
              secondaryAction={<DocsLink className="btn" />}
            >
              {t("apikeys.empty.body")}
            </Empty>
          </div>
        ) : (
          <div className="ak-table">
            <TableHead />
            <ul className="ak-list" aria-label={t("apikeys.listLabel")}>
              {active.map((key) => (
                <KeyRow
                  key={key.id}
                  apiKey={key}
                  deleting={deleting === key.id}
                  onDelete={(k) => void remove(k)}
                />
              ))}
            </ul>
            {expired.length > 0 && (
              <>
                <div className="ak-group">{t("apikeys.expiredGroup")}</div>
                <ul className="ak-list" aria-label={t("apikeys.expiredGroup")}>
                  {expired.map((key) => (
                    <KeyRow
                      key={key.id}
                      apiKey={key}
                      deleting={deleting === key.id}
                      onDelete={(k) => void remove(k)}
                    />
                  ))}
                </ul>
              </>
            )}
          </div>
        )}

        {data && data.length > 0 && (
          <p className="ak-foot">
            {t("apikeys.foot")} <code>Authorization: Bearer mcal_…</code>
          </p>
        )}
      </div>

      {creating && (
        <CreateKeyDialog
          onClose={() => setCreating(false)}
          onCreated={() => {
            toast(t("apikeys.createdToast"), "success");
            void reload();
          }}
        />
      )}
    </>
  );
}
