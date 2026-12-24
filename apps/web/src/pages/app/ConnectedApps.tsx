import { APP_SCOPES, type ConnectedApp } from "@marscal/contracts";
import { DateTime } from "luxon";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { api } from "../../api";
import { AppAccess } from "../../components/apps/AppAccess";
import { AppLogo } from "../../components/apps/AppLogo";
import "../../components/public/embed-admin.css";
import "./connected-apps.css";
import { apiErrorText, useRelative } from "../../components/teams/util";
import {
  Alert,
  Button,
  CopyButton,
  Dialog,
  Empty,
  ErrorNote,
  OverflowMenu,
  PageChrome,
  Segmented,
  Skeleton,
  useAction,
  useConfirm,
  useLoad,
  useToast,
} from "../../components/ui";
import { useDateTime, useT } from "../../i18n";
import { useMe } from "../../session";

const GUIDES = {
  claude: "claude.ai",
  chatgpt: "chatgpt.com",
  claudeCode: "claude.ai",
  codex: "chatgpt.com",
} as const;
type Guide = keyof typeof GUIDES;

function Command({ text }: { text: string }) {
  const t = useT();
  return (
    <div className="ak-curl">
      <pre className="code">{text}</pre>
      <span className="ak-curl-copy">
        <CopyButton text={text} iconOnly label={t("apps.copyCommand")} />
      </span>
    </div>
  );
}

function ConnectGuide({ url }: { url: string }) {
  const t = useT();
  const [guide, setGuide] = useState<Guide>("claude");
  const steps: Record<Guide, ReactNode[]> = {
    claude: [t("apps.claude.1"), t("apps.claude.2"), t("apps.claude.3")],
    chatgpt: [t("apps.chatgpt.1"), t("apps.chatgpt.2"), t("apps.chatgpt.3")],
    claudeCode: [
      <>
        {t("apps.claudeCode.1")}
        <Command text={`claude mcp add --transport http marscal ${url}`} />
      </>,
      t("apps.claudeCode.2"),
    ],
    codex: [
      <>
        {t("apps.codex.1")}
        <Command text={`codex mcp add marscal --url ${url}`} />
      </>,
      <>
        {t("apps.codex.2")}
        <Command text="codex mcp login marscal" />
      </>,
    ],
  };
  const note =
    guide === "claude"
      ? t("apps.claude.note")
      : guide === "chatgpt"
        ? t("apps.chatgpt.note")
        : undefined;
  return (
    <section className="ca-guide">
      <div className="ca-address">
        <span className="strong">{t("apps.address")}</span>
        <div className="ca-url">
          <code>{url}</code>
          <CopyButton text={url} />
        </div>
      </div>
      <Segmented
        className="ca-tabs"
        label={t("apps.guide")}
        value={guide}
        onChange={setGuide}
        options={(Object.keys(GUIDES) as Guide[]).map((value) => ({
          value,
          label: (
            <>
              <AppLogo host={GUIDES[value]} name={t(`apps.guide.${value}`)} size={16} />
              {t(`apps.guide.${value}`)}
            </>
          ),
        }))}
      />
      <ol className="ca-steps" key={guide}>
        {steps[guide].map((step, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed steps in order
          <li key={i}>{step}</li>
        ))}
      </ol>
      {note && <p className="ak-foot">{note}</p>}
    </section>
  );
}

const accessOf = ({ scopes }: ConnectedApp) => ({
  write: scopes.includes("marscal:write"),
  manage: scopes.includes("marscal:manage"),
});

/** What the person allowed, as the key of its text. */
function accessKey(app: ConnectedApp) {
  const { write, manage } = accessOf(app);
  if (manage) return write ? "all" : "manage";
  return write ? "write" : "read";
}

function AccessDialog({
  app,
  onClose,
  onSaved,
}: {
  app: ConnectedApp;
  onClose: () => void;
  onSaved: (app: ConnectedApp) => void;
}) {
  const t = useT();
  const [access, setAccess] = useState(accessOf(app));
  const { busy, error, run } = useAction();
  const save = async () => {
    const saved = await run(() => api.updateConnectedApp(app.id, access));
    if (saved) onSaved(saved);
  };
  return (
    <Dialog
      size="sm"
      title={t("apps.accessTitle", { name: app.name })}
      description={t("apps.accessHint")}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t("action.save")}
          </Button>
        </>
      }
    >
      <AppAccess
        name={app.name}
        scopes={APP_SCOPES}
        value={access}
        onChange={setAccess}
        disabled={busy}
      />
      <ErrorNote error={error} />
    </Dialog>
  );
}

function AppRow({
  app,
  removing,
  onEdit,
  onRemove,
}: {
  app: ConnectedApp;
  removing: boolean;
  /** Missing while an administrator has turned connected apps off. */
  onEdit?: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const me = useMe();
  const dt = useDateTime();
  const relative = useRelative();
  const when = (iso: string) => (
    <span title={dt(iso, me.timezone).toLocaleString(DateTime.DATETIME_MED)}>{relative(iso)}</span>
  );
  return (
    <li className={`ak-row${removing ? " deleting" : ""}`}>
      <div className="ak-name">
        <span className="icon-tile" aria-hidden="true">
          <AppLogo host={app.host} name={app.name} />
        </span>
        <div className="ak-name-text">
          <span className="ak-title" title={app.name}>
            {app.name}
          </span>
          <code className="ak-prefix">{app.host}</code>
        </div>
      </div>
      <div className="ak-cell">
        <span className="ak-cell-label">{t("apps.col.access")}</span>
        {t(`apps.access.${accessKey(app)}`)}
      </div>
      <div className="ak-cell">
        <span className="ak-cell-label">{t("apps.col.lastUsed")}</span>
        {app.lastUsedAt ? (
          when(app.lastUsedAt)
        ) : (
          <span className="muted">{t("apps.neverUsed")}</span>
        )}
      </div>
      <div className="ak-cell">
        <span className="ak-cell-label">{t("apps.col.connected")}</span>
        {when(app.createdAt)}
      </div>
      <div className="ak-actions">
        <OverflowMenu
          label={t("apps.actionsFor", { name: app.name })}
          items={[
            ...(onEdit
              ? [{ label: t("apps.changeAccess"), icon: "edit" as const, onSelect: onEdit }]
              : []),
            { label: t("apps.disconnect"), icon: "trash", danger: true, onSelect: onRemove },
          ]}
        />
      </div>
    </li>
  );
}

export function ConnectedAppsPage() {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const { data, error, reload, setData } = useLoad(() => api.connectedApps());
  // Apps connect from another tab or a terminal: the list is up to date on the way back.
  const refresh = useEffectEvent(() => {
    if (!document.hidden) void reload();
  });
  useEffect(() => {
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  const [removing, setRemoving] = useState<string | null>(null);
  const [editing, setEditing] = useState<ConnectedApp>();

  const remove = async (app: ConnectedApp) => {
    const ok = await confirm({
      title: t("apps.disconnectTitle", { name: app.name }),
      message: t("apps.disconnectBody"),
      consequences: [
        { icon: "zap", text: t("apps.disconnect.stops") },
        { icon: "info", text: t("apps.disconnect.kept") },
      ],
      confirmLabel: t("apps.disconnect"),
    });
    if (!ok) return;
    setRemoving(app.id);
    try {
      await api.disconnectApp(app.id);
      setData((d) => d && { ...d, apps: d.apps.filter((x) => x.id !== app.id) });
      toast(t("apps.disconnected"), "success");
    } catch (err) {
      toast(apiErrorText(t, err), "danger");
    } finally {
      setRemoving(null);
    }
  };

  return (
    <>
      <PageChrome />
      <div className="ak-page">
        <div className="ak-section-head">
          <div>
            <h2>{t("nav.connectedApps")}</h2>
            <p className="muted small">{t("apps.subtitle")}</p>
          </div>
        </div>
        <ErrorNote error={error} onRetry={() => void reload()} title={t("apps.loadError")} />
        {!data ? (
          !error && (
            <div className="ak-page" aria-busy="true">
              <span className="sr-only" role="status">
                {t("state.loading")}
              </span>
              <Skeleton height={220} radius={12} />
              <Skeleton height={96} radius={12} />
            </div>
          )
        ) : (
          <>
            {data.allowed ? (
              <ConnectGuide url={data.serverUrl} />
            ) : (
              <Alert tone="warning" title={t("apps.off.title")}>
                {t("apps.off.body")}
              </Alert>
            )}
            {data.apps.length === 0 ? (
              data.allowed && (
                <div className="ak-empty">
                  <Empty icon="zap" title={t("apps.empty.title")} compact>
                    {t("apps.empty.body")}
                  </Empty>
                </div>
              )
            ) : (
              <div className="ak-table ca-table">
                <div className="ak-head" aria-hidden="true">
                  <span>{t("apps.col.name")}</span>
                  <span>{t("apps.col.access")}</span>
                  <span>{t("apps.col.lastUsed")}</span>
                  <span>{t("apps.col.connected")}</span>
                  <span />
                </div>
                <ul className="ak-list" aria-label={t("apps.listLabel")}>
                  {data.apps.map((app) => (
                    <AppRow
                      key={app.id}
                      app={app}
                      removing={removing === app.id}
                      onEdit={data.allowed ? () => setEditing(app) : undefined}
                      onRemove={() => void remove(app)}
                    />
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
      {editing && (
        <AccessDialog
          app={editing}
          onClose={() => setEditing(undefined)}
          onSaved={(saved) => {
            setData((d) => d && { ...d, apps: d.apps.map((x) => (x.id === saved.id ? saved : x)) });
            setEditing(undefined);
            toast(t("apps.accessSaved"), "success");
          }}
        />
      )}
    </>
  );
}
