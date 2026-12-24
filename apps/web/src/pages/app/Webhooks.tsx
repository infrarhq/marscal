import type { Webhook, WebhookCreated } from "@marscal/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../../api";
import { useTeamName } from "../../components/automation/OwnerSelect";
import {
  DeliveriesInspector,
  type DeliveriesState,
  HealthLabel,
  healthOf,
  SecretReveal,
  splitUrl,
  useWebhookPing,
  VerifyDialog,
  WEBHOOK_ERRORS,
  WebhookDialog,
} from "../../components/automation/WebhookParts";
import { Icon } from "../../components/icons";
import { apiErrorText, useRelative } from "../../components/teams/util";
import {
  Badge,
  Button,
  Empty,
  ErrorNote,
  InspectorLayout,
  OverflowMenu,
  PageChrome,
  RefetchLine,
  Skeleton,
  StatusDot,
  Switch,
  useConfirm,
  useLoad,
  useToast,
} from "../../components/ui";
import { useT } from "../../i18n";
import "../../components/automation/automation.css";

/** Milliseconds after a test at which the deliveries are checked again. */
const PING_CHECKS = [1500, 4000, 8000, 14000];
const PING_WINDOW = 13000;

function WebhooksSkeleton() {
  return (
    <div className="card wh-list" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <div key={i} className="list-row divided wh-row">
          <span className="body">
            <Skeleton width="45%" height={18} />
            <Skeleton width="60%" height={20} />
            <Skeleton width="35%" height={14} />
          </span>
          <Skeleton width={72} height={18} />
        </div>
      ))}
    </div>
  );
}

export function WebhooksPage() {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const teamName = useTeamName();
  const relative = useRelative();
  const ping = useWebhookPing();
  const [params, setParams] = useSearchParams();
  const { data, error, loading, reload, setData } = useLoad(() => api.webhooks());
  const [deliveries, setDeliveries] = useState<Record<string, DeliveriesState>>({});
  const [dialog, setDialog] = useState<{ webhook: Webhook | null } | null>(null);
  const [created, setCreated] = useState<WebhookCreated | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [toggling, setToggling] = useState<string | null>(null);
  const [pinging, setPinging] = useState<string | null>(null);
  const [pingAt, setPingAt] = useState<Record<string, number>>({});
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const openId = params.get("open");
  const selected = data?.find((h) => h.id === openId) ?? null;
  const select = (id: string | null) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (id) next.set("open", id);
        else next.delete("open");
        return next;
      },
      { replace: true },
    );

  const loadDeliveries = useCallback(async (id: string) => {
    setDeliveries((m) => ({ ...m, [id]: { ...m[id], loading: true } }));
    try {
      const list = await api.webhookDeliveries(id);
      setDeliveries((m) => ({ ...m, [id]: { data: list, loading: false } }));
    } catch (err) {
      setDeliveries((m) => ({ ...m, [id]: { ...m[id], error: err, loading: false } }));
    }
  }, []);

  // Health comes from each endpoint's latest deliveries, loaded after the list.
  useEffect(() => {
    for (const hook of data ?? []) if (!deliveries[hook.id]) void loadDeliveries(hook.id);
  }, [data, deliveries, loadDeliveries]);

  useEffect(
    () => () => {
      for (const id of timers.current) clearTimeout(id);
    },
    [],
  );

  const toggle = async (hook: Webhook, active: boolean) => {
    setToggling(hook.id);
    try {
      const updated = await api.updateWebhook(hook.id, {
        url: hook.url,
        events: [...hook.events],
        active,
      });
      setData((list) => list?.map((x) => (x.id === hook.id ? updated : x)));
      toast(active ? t("webhooks.activated") : t("webhooks.paused"), "success");
    } catch (err) {
      toast(apiErrorText(t, err, WEBHOOK_ERRORS), "danger");
    } finally {
      setToggling(null);
    }
  };

  const remove = async (hook: Webhook) => {
    const { host, path } = splitUrl(hook.url);
    const ok = await confirm({
      title: t("webhooks.deleteTitle", { host: `${host}${path}` }),
      message: t("webhooks.deleteMessage", { url: hook.url }),
      consequences: [{ icon: "list", text: t("webhooks.deleteHistory") }],
      confirmLabel: t("webhooks.deleteConfirm"),
    });
    if (!ok) return;
    try {
      await api.deleteWebhook(hook.id);
      setData((list) => list?.filter((x) => x.id !== hook.id));
      if (openId === hook.id) select(null);
      toast(t("webhooks.deleted"), "success");
    } catch (err) {
      toast(apiErrorText(t, err), "danger");
    }
  };

  const test = async (hook: Webhook) => {
    // A paused endpoint receives nothing, tests included (the worker skips it).
    if (!hook.active) return;
    setPinging(hook.id);
    const ok = await ping(hook);
    setPinging(null);
    if (!ok) return;
    setPingAt((m) => ({ ...m, [hook.id]: Date.now() }));
    select(hook.id);
    for (const ms of PING_CHECKS)
      timers.current.push(setTimeout(() => void loadDeliveries(hook.id), ms));
  };

  const isWaiting = (hook: Webhook) => {
    const at = pingAt[hook.id];
    if (!at || Date.now() - at > PING_WINDOW) return false;
    const list = deliveries[hook.id]?.data ?? [];
    return !list.some((d) => d.event === "ping" && Date.parse(d.createdAt) >= at - 2000);
  };

  const newButton = (
    <Button variant="primary" icon="plus" onClick={() => setDialog({ webhook: null })}>
      {t("webhooks.new")}
    </Button>
  );

  const list = data ?? [];
  const index = selected ? list.findIndex((h) => h.id === selected.id) : -1;
  const inspector = selected ? (
    <DeliveriesInspector
      key={selected.id}
      webhook={selected}
      state={deliveries[selected.id]}
      pinging={pinging === selected.id}
      waiting={isWaiting(selected)}
      position={list.length > 1 ? { index: index + 1, total: list.length } : undefined}
      onPrevious={index > 0 ? () => select(list[index - 1]?.id ?? null) : undefined}
      onNext={index < list.length - 1 ? () => select(list[index + 1]?.id ?? null) : undefined}
      onReload={() => void loadDeliveries(selected.id)}
      onPing={() => void test(selected)}
      onClose={() => select(null)}
    />
  ) : null;

  return (
    <div className="wh-page">
      <PageChrome />
      <InspectorLayout dock="sheet" inspector={inspector} onDismiss={() => select(null)}>
        <div className="wh-head">
          <div className="wh-head-text">
            <h2>{t("webhooks.title")}</h2>
            <p className="muted small">{t("webhooks.subtitle")}</p>
          </div>
          {newButton}
        </div>
        {(data?.length ?? 0) > 0 && (
          <p className="wh-signed">
            <Icon name="shield" size={14} />
            <span>{t("webhooks.signed")}</span>
            <code>x-marscal-signature</code>
            <button type="button" className="link-btn" onClick={() => setVerifyOpen(true)}>
              {t("webhooks.howToVerify")}
            </button>
          </p>
        )}

        {loading && !data ? (
          <WebhooksSkeleton />
        ) : error && !data ? (
          <ErrorNote error={error} title={t("webhooks.loadError")} onRetry={() => void reload()} />
        ) : list.length === 0 ? (
          <div className="card">
            <Empty
              icon="webhook"
              title={t("webhooks.empty.title")}
              action={newButton}
              secondaryAction={
                <Button variant="ghost" icon="shield" onClick={() => setVerifyOpen(true)}>
                  {t("webhooks.howToVerify")}
                </Button>
              }
            >
              {t("webhooks.empty.body")}
            </Empty>
          </div>
        ) : (
          <>
            {error && (
              <ErrorNote
                error={error}
                title={t("webhooks.loadError")}
                onRetry={() => void reload()}
              />
            )}
            <div className="card wh-list">
              <RefetchLine active={loading} />
              {list.map((hook) => {
                const { host, path } = splitUrl(hook.url);
                const state = deliveries[hook.id];
                const health = healthOf(hook, state?.data);
                const all = hook.events.length === 8;
                const shownEvents = hook.events.length > 3 ? hook.events.slice(0, 2) : hook.events;
                const more = hook.events.length - shownEvents.length;
                const scope = hook.teamId
                  ? (teamName(hook.teamId) ?? t("webhooks.scope.team"))
                  : t("webhooks.scope.personal");
                const last = state?.data?.[0];
                return (
                  <div
                    key={hook.id}
                    className={`list-row divided wh-row${hook.active ? "" : " paused"}${
                      selected?.id === hook.id ? " selected" : ""
                    }`}
                  >
                    <span className="body">
                      <span className="wh-url">
                        <button
                          type="button"
                          className="wh-row-open"
                          title={hook.url}
                          aria-label={`${hook.url}. ${t("webhooks.deliveries.open")}`}
                          onClick={() => select(selected?.id === hook.id ? null : hook.id)}
                        >
                          <span className="wh-host">{host}</span>
                          <span className="wh-path">{path}</span>
                        </button>
                      </span>
                      <span className="wh-row-events">
                        {all ? (
                          <Badge>{t("webhooks.events.allCount", { count: 8 })}</Badge>
                        ) : (
                          <>
                            {shownEvents.map((ev) => (
                              <Badge key={ev} title={ev}>
                                {t(`webhooks.event.${ev}`)}
                              </Badge>
                            ))}
                            {more > 0 && (
                              <Badge
                                outline
                                title={hook.events
                                  .slice(2)
                                  .map((ev) => t(`webhooks.event.${ev}`))
                                  .join(", ")}
                              >
                                {t("webhooks.events.more", { count: more })}
                              </Badge>
                            )}
                          </>
                        )}
                      </span>
                      <span className="meta">
                        <Icon name={hook.teamId ? "users" : "user"} size={14} />
                        <span className="truncate">
                          {scope}
                          {last &&
                            ` · ${t("webhooks.lastDelivery", { when: relative(last.createdAt) })}`}
                        </span>
                      </span>
                    </span>
                    <span className="wh-side">
                      {health ? (
                        <HealthLabel health={health} />
                      ) : state && !state.loading && state.error ? (
                        <span
                          className="wh-health unknown"
                          title={t("webhooks.deliveries.loadError")}
                        >
                          <StatusDot>{t("webhooks.health.unknown")}</StatusDot>
                        </span>
                      ) : (
                        <Skeleton width={72} height={16} />
                      )}
                      <span className="wh-controls">
                        <Switch
                          checked={hook.active}
                          disabled={toggling === hook.id}
                          label={t("webhooks.toggle", { host })}
                          onChange={(active) => void toggle(hook, active)}
                        />
                        <OverflowMenu
                          label={t("webhooks.menu", { host })}
                          items={[
                            {
                              label: t("webhooks.deliveries.open"),
                              icon: "list",
                              onSelect: () => select(hook.id),
                            },
                            {
                              label: t("action.test"),
                              icon: "zap",
                              disabled: !hook.active || pinging === hook.id,
                              reason: hook.active ? undefined : t("webhooks.test.pausedReason"),
                              onSelect: () => void test(hook),
                            },
                            {
                              label: t("action.edit"),
                              icon: "edit",
                              onSelect: () => setDialog({ webhook: hook }),
                            },
                            {
                              label: t("action.delete"),
                              icon: "trash",
                              danger: true,
                              divider: true,
                              onSelect: () => void remove(hook),
                            },
                          ]}
                        />
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="wh-note">
              <Icon name="info" size={14} />
              {t("webhooks.retryNote")}
            </p>
          </>
        )}
      </InspectorLayout>

      {dialog && (
        <WebhookDialog
          webhook={dialog.webhook}
          onClose={() => setDialog(null)}
          onSaved={(hook) => {
            setDialog(null);
            setData((items) => items?.map((x) => (x.id === hook.id ? hook : x)));
            toast(t("webhooks.saved"), "success");
          }}
          onCreated={(hook) => {
            setDialog(null);
            // The secret dialog itself says "Webhook created"; a toast would repeat it over its footer.
            setCreated(hook);
            void reload();
          }}
        />
      )}
      {created && <SecretReveal webhook={created} onClose={() => setCreated(null)} />}
      {verifyOpen && <VerifyDialog onClose={() => setVerifyOpen(false)} />}
    </div>
  );
}
