import type { AuthorizationQuery } from "@marscal/contracts";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router";
import { api } from "../api";
import { Icon } from "../components/icons";
import {
  Alert,
  Avatar,
  Button,
  ErrorNote,
  Skeleton,
  Spinner,
  ToggleRow,
  useAction,
  useLoad,
  Wordmark,
} from "../components/ui";
import { useT } from "../i18n";
import { useMe, useSession } from "../session";
import "./connect.css";

const PARAMS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "scope",
  "state",
  "code_challenge",
  "code_challenge_method",
  "resource",
] as const satisfies (keyof AuthorizationQuery)[];

/** Only the parameters the server knows: apps may send others, which are ignored. */
function readRequest(search: string): AuthorizationQuery {
  const params = new URLSearchParams(search);
  const request: AuthorizationQuery = {};
  for (const name of PARAMS) {
    const value = params.get(name);
    if (value !== null) request[name] = value;
  }
  return request;
}

/** The code an app receives works for two minutes. */
const CODE_MS = 120_000;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const TAB_PAGE = "/connecting.html";

/** The new tab can be sent on, and closed later, once its own page is there. */
async function ready(tab: Window): Promise<boolean> {
  for (let i = 0; i < 60 && !tab.closed; i++) {
    if (tab.location.pathname === TAB_PAGE && tab.document.readyState === "complete") return true;
    await pause(50);
  }
  return false;
}

/** Waits until the app has used its code: only then is it connected. */
async function connected(id: string): Promise<boolean> {
  const until = Date.now() + CODE_MS;
  while (Date.now() < until) {
    await pause(1000);
    const list = await api.connectedApps().catch(() => undefined);
    if (list?.apps.some((app) => app.id === id)) return true;
  }
  return false;
}

/** /oauth/authorize: a person decides whether an app may use Marscal for them. */
export function ConnectPage() {
  const t = useT();
  const me = useMe();
  const { refresh } = useSession();
  const { search } = useLocation();
  const request = useMemo(() => readRequest(search), [search]);
  const gated = me.security.enrollmentRequired;
  const { data, error, reload } = useLoad(
    async () => (gated ? undefined : api.authorization(request)),
    [request, gated],
  );
  const [write, setWrite] = useState(true);
  // Off until the person wants it: it decides what every guest can book.
  const [manage, setManage] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [ending, setEnding] = useState<"waiting" | "done" | "late">();
  const decision = useAction();

  useEffect(() => {
    const before = document.title;
    document.title = `${t("connect.title")} · Marscal`;
    return () => {
      document.title = before;
    };
  }, [t]);

  // A request the app got wrong: it is told so at its own address, already checked.
  useEffect(() => {
    if (data?.status !== "redirect") return;
    setLeaving(true);
    window.location.assign(data.url);
  }, [data]);

  const decide = async (approve: boolean) => {
    // An app on this computer answers with a bare page of its own. It opens in another tab, so
    // that this one can say how it went. Without that tab the browser goes there as usual.
    // It has to open during the click, or browsers block it.
    const local = approve && consent?.returnHost === null;
    const tab = local ? window.open(TAB_PAGE, "_blank") : null;
    const result = await decision.run(() =>
      api.decideAuthorization({ request, approve, write, manage }),
    );
    if (tab && result?.id && (await ready(tab).catch(() => false))) {
      tab.location.replace(result.url);
      setEnding("waiting");
      const done = await connected(result.id);
      // An app that failed says why in its tab.
      if (done) tab.close();
      setEnding(done ? "done" : "late");
      return;
    }
    tab?.close();
    if (!result) return;
    setLeaving(true);
    window.location.assign(result.url);
  };

  const switchAccount = async () => {
    // Signing out sends this page to the sign in page, which returns here.
    await decision.run(async () => {
      await api.logout();
      await refresh();
    });
  };

  const consent = data?.status === "consent" ? data : undefined;
  const busy = decision.busy || leaving;

  return (
    <main className="connect">
      <div className="connect-brand">
        <Wordmark size={24} />
      </div>
      <div className="connect-card">
        {gated ? (
          <>
            <h1>{t("connect.title")}</h1>
            <Alert
              tone="warning"
              action={
                <Link className="btn sm" to="/app/security">
                  {t("connect.openSecurity")}
                </Link>
              }
            >
              {t("connect.needsTwoFactor")}
            </Alert>
          </>
        ) : error ? (
          <>
            <h1>{t("connect.failed")}</h1>
            <ErrorNote error={error} onRetry={() => void reload()} />
            <p className="connect-note">{t("connect.failedHint")}</p>
          </>
        ) : !consent ? (
          <div className="connect-loading" aria-busy="true">
            <span className="sr-only" role="status">
              {t("state.loading")}
            </span>
            <Skeleton width="70%" height={28} />
            <Skeleton height={56} radius={8} />
            <Skeleton height={120} radius={8} />
          </div>
        ) : ending ? (
          <div className="connect-ending" role="status">
            <span className={`connect-mark ${ending}`} aria-hidden="true">
              {ending === "waiting" ? (
                <Spinner />
              ) : (
                <Icon name={ending === "done" ? "check" : "alert"} size={22} />
              )}
            </span>
            <h1>{t(`connect.${ending}`, { name: consent.name })}</h1>
            <p>{t(`connect.${ending}Hint`, { name: consent.name })}</p>
            {ending === "done" && (
              <>
                <p className="connect-note">{t("connect.doneClose")}</p>
                <Link className="btn" to="/app/connected-apps">
                  {t("connect.manage")}
                </Link>
              </>
            )}
          </div>
        ) : (
          <>
            <header className="connect-head">
              <h1>{t("connect.heading", { name: consent.name })}</h1>
              <p>
                <span className="connect-host">
                  <Icon name="globe" size={14} />
                  {t("connect.host", { host: consent.host })}
                </span>
              </p>
            </header>

            <div className="connect-account">
              <Avatar name={me.name} />
              <div className="connect-account-text">
                <span className="strong">{me.name}</span>
                <span className="muted small">{me.email}</span>
              </div>
              {/* A company sign in would only bring the same person back. */}
              {me.authMethod === "email" && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void switchAccount()}
                >
                  {t("connect.switch")}
                </Button>
              )}
            </div>

            <div className="connect-scopes">
              <div className="connect-scope">
                <span className="strong">{t("connect.read")}</span>
                <span className="muted small">{t("connect.readHint")}</span>
              </div>
              {consent.scopes.includes("marscal:write") && (
                <ToggleRow
                  title={t("connect.write")}
                  description={t("connect.writeHint", { name: consent.name })}
                  checked={write}
                  onChange={setWrite}
                  disabled={busy}
                />
              )}
              {consent.scopes.includes("marscal:manage") && (
                <ToggleRow
                  title={t("connect.manageSetup")}
                  description={t("connect.manageSetupHint")}
                  checked={manage}
                  onChange={setManage}
                  disabled={busy}
                />
              )}
            </div>

            <p className="connect-note">{t("connect.data", { name: consent.name })}</p>
            <p className="connect-note">
              {consent.returnHost
                ? t("connect.return", { host: consent.returnHost })
                : t("connect.returnLocal")}
            </p>

            <ErrorNote error={decision.error} />
            <div className="connect-actions">
              <Button size="lg" disabled={busy} onClick={() => void decide(false)}>
                {t("connect.deny")}
              </Button>
              <Button variant="primary" size="lg" loading={busy} onClick={() => void decide(true)}>
                {t("connect.allow")}
              </Button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
