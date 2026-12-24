import type { LoginResult } from "@marscal/contracts";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Navigate, useSearchParams } from "react-router";
import { ApiError, api } from "../api";
import { CloudLegalLinks } from "../components/CloudLegalLinks";
import { Icon, type IconName } from "../components/icons";
import {
  Alert,
  Badge,
  Button,
  buttonClass,
  CodeInput,
  errorMessage,
  Field,
  Input,
  Skeleton,
  Wordmark,
} from "../components/ui";
import { type TFunction, useT } from "../i18n";
import { passkeyCancelled, passkeyErrorKey } from "../lib/webauthn";
import { useSession } from "../session";
import "./login.css";

const RESEND_SECONDS = 30;
const SYMBOL_SRC = "/brand/symbol.svg?v=20261023-craters";

type Methods = Extract<LoginResult, { status: "mfa_required" }>["methods"];
type Step =
  | { kind: "email" }
  | { kind: "code" }
  | { kind: "terms"; code: string; version: string }
  | { kind: "mfa"; methods: Methods };
type CodeMethod = "totp" | "recovery";
/** An error or a calm notice, shown in the alert slot of the current step. */
type Message = { tone: "danger" | "neutral" | "info"; text: string };

/** Friendly copy for each sign in error code; anything else shows the server message. */
const CODE_ERRORS: Record<string, string> = {
  invalid_code: "login.email.error.invalidCode",
  too_many_attempts: "login.email.error.tooManyAttempts",
  rate_limited: "login.email.error.rateLimited",
  email_domain_not_allowed: "login.email.error.domain",
  account_disabled: "login.error.account_disabled",
  member_limit: "login.error.member_limit",
  account_exists: "login.error.account_exists",
};
const MFA_ERRORS: Record<string, string> = {
  invalid_code: "login.mfa.error.invalidCode",
  too_many_attempts: "login.mfa.error.tooManyAttempts",
  account_disabled: "login.error.account_disabled",
};

function errorText(t: TFunction, err: unknown, codes: Record<string, string>): string {
  const key = (err instanceof ApiError ? codes[err.code] : undefined) ?? passkeyErrorKey(err);
  if (err instanceof ApiError) return key ? t(key) : errorMessage(err);
  if (key) return t(key);
  if (err instanceof TypeError) return t("login.error.network");
  return errorMessage(err);
}

/** Only same-origin paths; anything else lands on the dashboard. */
function safePath(path: string | null | undefined): string {
  if (!path?.startsWith("/")) return "/app";
  const url = URL.canParse(path, location.origin) ? new URL(path, location.origin) : null;
  return url?.origin === location.origin ? url.pathname + url.search + url.hash : "/app";
}

function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/** The organisation's own name, or null on an instance that kept the default. */
function organisationName(instanceName: string | undefined): string | null {
  const name = instanceName?.trim();
  return name && name.toLowerCase() !== "marscal" ? name : null;
}

/** Splits a translated sentence around one placeholder, to style the value inline. */
function around(t: TFunction, key: string, name: string, node: ReactNode): ReactNode {
  const [before, after] = t(key, { [name]: "\u0000" }).split("\u0000");
  return (
    <>
      {before}
      {node}
      {after}
    </>
  );
}

export function LoginPage() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const { me, config, configError, reloadConfig, refresh } = useSession();
  const requestedReturnTo = params.get("returnTo");
  const returnTo = safePath(requestedReturnTo);
  const ssoError = params.get("error");
  const organisation = params.get("organisation") ?? undefined;
  const invitation = params.get("invitation") ?? undefined;
  // The website sends people who have no account yet here.
  const signingUp = params.has("signup") && !invitation;
  const joining = invitation ? { invitation } : {};
  const [company, setCompany] = useState("");

  const [step, setStep] = useState<Step>({ kind: "email" });
  const [email, setEmail] = useState(() => (params.get("email") ?? "").slice(0, 254));
  const [emailError, setEmailError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [codeMethod, setCodeMethod] = useState<CodeMethod | null>(null);
  const [busy, setBusy] = useState(false);
  const [waitingPasskey, setWaitingPasskey] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [rejections, setRejections] = useState(0);
  const [signedInTo, setSignedInTo] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(0);
  /** Bumped after a new code is sent, to bring focus back to the code cells. */
  const [resends, setResends] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  /** Set while the sign in options load again after a failure. */
  const [retrying, setRetrying] = useState(false);
  const retryRef = useRef<HTMLDivElement>(null);

  // A retry that fails again keeps the alert; hand focus back to its button.
  useEffect(() => {
    if (!configError || !retrying) return;
    setRetrying(false);
    requestAnimationFrame(() => retryRef.current?.querySelector("button")?.focus());
  }, [configError, retrying]);

  // Ticks once a second while the "send a new code" cooldown runs.
  useEffect(() => {
    if (resendAt <= now) return;
    const id = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(id);
  }, [resendAt, now]);
  const cooldown = Math.max(0, Math.ceil((resendAt - now) / 1000));

  const org = organisationName(config?.instanceName);
  const title =
    step.kind === "code"
      ? t("login.code.title")
      : step.kind === "mfa"
        ? t("login.mfa.title")
        : step.kind === "terms" || (signingUp && config?.shared)
          ? t("login.signup.title")
          : config
            ? t("login.titleTo", { name: org ?? "Marscal" })
            : t("login.title");

  const tabTitle = step.kind === "email" ? t("login.title") : title;
  useEffect(() => {
    const before = document.title;
    document.title = `${tabTitle} · Marscal`;
    return () => {
      document.title = before;
    };
  }, [tabTitle]);

  if (me) return <Navigate to={signedInTo ?? returnTo} replace />;

  const sso = config?.providerName ?? null;
  const emailLogin = config?.emailLogin ?? false;

  async function attempt(fn: () => Promise<void>, onError: (err: unknown) => void) {
    if (busy) return;
    // A busy control is disabled, which drops focus to the page; put it back after.
    const focused = document.activeElement;
    setBusy(true);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
      requestAnimationFrame(() => {
        const lost = !document.activeElement || document.activeElement === document.body;
        if (lost && focused instanceof HTMLElement && focused.isConnected) focused.focus();
      });
    }
  }

  const fail = (text: string) => setMessage({ tone: "danger", text });
  /** A rejected code: clear it, mark the cells and shake them once. */
  const reject = (text: string) => {
    fail(text);
    setRejections((n) => n + 1);
  };

  async function finish(result: LoginResult) {
    if (result.status === "mfa_required") {
      setStep({ kind: "mfa", methods: result.methods });
      // Without a passkey the code form is the only way forward, so open it.
      setCodeMethod(result.methods.passkey ? null : result.methods.totp ? "totp" : "recovery");
      setMfaCode("");
      return;
    }
    setSignedInTo(safePath(result.returnTo));
    await refresh();
  }

  function restart(text: string | null = null) {
    setStep({ kind: "email" });
    setCode("");
    setMfaCode("");
    setCodeMethod(null);
    setMessage(text ? { tone: "danger", text } : null);
  }

  async function sendCode(resend: boolean) {
    setEmailError(null);
    await attempt(
      async () => {
        await api.emailLoginStart({ email: email.trim(), ...joining });
        setResendAt(Date.now() + RESEND_SECONDS * 1000);
        setNow(Date.now());
        setCode("");
        setRejections(0);
        setStep({ kind: "code" });
        if (resend) {
          setMessage({ tone: "info", text: t("login.code.resent") });
          setResends((n) => n + 1);
        }
      },
      (err) => {
        // A refused address belongs to the field; everything else to the alert slot.
        if (!resend && err instanceof ApiError && err.code === "email_domain_not_allowed")
          setEmailError(t("login.email.error.domain"));
        else fail(errorText(t, err, CODE_ERRORS));
      },
    );
  }

  async function verifyCode(value: string, acceptTerms?: string) {
    if (!/^\d{6}$/.test(value)) return;
    await attempt(
      async () => {
        const result = await api.emailLoginVerify({
          email: email.trim(),
          code: value,
          timezone: browserTimeZone(),
          ...joining,
          ...(acceptTerms ? { acceptTerms } : {}),
          ...(requestedReturnTo ? { returnTo: requestedReturnTo } : {}),
        });
        // A new workspace: the same code finishes the sign up once the terms are accepted.
        if (result.status === "terms_required")
          setStep({ kind: "terms", code: value, version: result.version });
        else await finish(result);
      },
      (err) => {
        setCode("");
        if (acceptTerms) setStep({ kind: "code" });
        reject(errorText(t, err, CODE_ERRORS));
      },
    );
  }

  function mfaFailed(err: unknown) {
    if (err instanceof ApiError && err.code === "mfa_expired") {
      restart(t("login.mfa.error.expired"));
      return;
    }
    // Closing the passkey prompt is a choice, not an error worth shouting about.
    if (passkeyCancelled(err)) {
      setMessage({ tone: "neutral", text: t("passkey.error.cancelled") });
      return;
    }
    fail(errorText(t, err, MFA_ERRORS));
  }

  async function signInWithPasskey() {
    await attempt(async () => {
      setWaitingPasskey(true);
      try {
        // Loaded on demand: most visitors never reach the second step.
        const [{ startAuthentication }, optionsJSON] = await Promise.all([
          import("@simplewebauthn/browser"),
          api.mfaPasskeyOptions(),
        ]);
        const response = await startAuthentication({ optionsJSON });
        await finish(await api.mfaPasskeyVerify(response));
      } finally {
        setWaitingPasskey(false);
      }
    }, mfaFailed);
  }

  async function verifyMfaCode(value: string) {
    const clean = value.trim().toLowerCase().replace(/\s+/g, "");
    if (clean.length < 6) return;
    await attempt(
      async () => finish(await api.mfaCode({ code: clean })),
      (err) => {
        setMfaCode("");
        if (err instanceof ApiError && err.code !== "mfa_expired") setRejections((n) => n + 1);
        mfaFailed(err);
      },
    );
  }

  function chooseCodeMethod(next: CodeMethod) {
    setCodeMethod((current) => (current === next ? null : next));
    setMfaCode("");
    setMessage(null);
  }

  const messageSlot = message && (
    <div className="login-alert" role={message.tone === "danger" ? undefined : "status"}>
      <Alert tone={message.tone}>{message.text}</Alert>
    </div>
  );

  let content: ReactNode;
  if (step.kind === "email") {
    const ssoMessage =
      ssoError &&
      (t(`login.error.${ssoError}`) === `login.error.${ssoError}`
        ? t("login.error.login_failed")
        : t(`login.error.${ssoError}`));
    content = (
      <>
        <header className="login-head">
          <p className="overline">
            {t(signingUp && config?.shared ? "login.signup.overline" : "login.overline")}
          </p>
          <h1>{title}</h1>
          {!config
            ? !configError && !retrying && <Skeleton height={20} width="80%" />
            : (sso || emailLogin) && (
                <p className="login-lead">
                  {signingUp && config.shared
                    ? t("login.signup.lead")
                    : emailLogin && !sso
                      ? t("login.subtitleEmail")
                      : org
                        ? t("login.subtitleOrg", { org })
                        : t("login.subtitle")}
                </p>
              )}
        </header>
        <div className="login-body">
          {ssoMessage && !message && (
            <div className="login-alert">
              <Alert tone="danger">{ssoMessage}</Alert>
            </div>
          )}
          {messageSlot}
          {!config && (configError || retrying) ? (
            <div ref={retryRef}>
              <Alert
                tone="danger"
                action={
                  <Button
                    size="sm"
                    icon="refresh"
                    loading={retrying}
                    onClick={() => {
                      setRetrying(true);
                      reloadConfig();
                    }}
                  >
                    {t("action.retry")}
                  </Button>
                }
              >
                {t("login.error.config")}
              </Alert>
            </div>
          ) : !config ? (
            <div className="login-actions" aria-busy="true">
              <Skeleton height={44} radius={8} />
              <Skeleton height={44} radius={8} />
            </div>
          ) : !sso && !emailLogin ? (
            <Alert tone="info">{t("login.unavailable")}</Alert>
          ) : (
            <div className="login-actions">
              {sso && (
                <a
                  className={buttonClass({ variant: "primary", size: "lg", block: true })}
                  href={api.loginUrl(returnTo, organisation)}
                >
                  <Icon name="shield" />
                  {t("login.continueWith", { provider: sso })}
                </a>
              )}
              {sso && emailLogin && (
                <div className="login-divider">
                  <span>{t("login.or")}</span>
                </div>
              )}
              {emailLogin && (
                <form
                  className="login-email"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendCode(false);
                  }}
                >
                  <Field label={t("login.email.label")} error={emailError}>
                    <Input
                      icon="mail"
                      type="email"
                      required
                      maxLength={254}
                      autoComplete="email"
                      inputMode="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder={t("login.email.placeholder")}
                      value={email}
                      invalid={!!emailError}
                      readOnly={busy}
                      // Back from a later step the address is kept: focus it to edit.
                      autoFocus={!sso || email !== ""}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (emailError) setEmailError(null);
                      }}
                    />
                  </Field>
                  <Button
                    type="submit"
                    variant={sso ? "secondary" : "primary"}
                    size="lg"
                    block
                    loading={busy}
                  >
                    {busy ? t("login.email.sending") : t("login.email.send")}
                  </Button>
                  <p className="login-note">{t("login.email.hint")}</p>
                </form>
              )}
              {config.shared && !sso && !invitation && !signingUp && (
                <form
                  className="login-email"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const next = new URLSearchParams(params);
                    next.delete("error");
                    next.set("organisation", company.trim().toLowerCase());
                    setParams(next);
                  }}
                >
                  <div className="login-divider">
                    <span>{t("login.or")}</span>
                  </div>
                  <Field
                    label={t("login.company.label")}
                    hint={t("login.company.hint")}
                    error={organisation ? t("login.company.none", { name: organisation }) : null}
                  >
                    <Input
                      icon="shield"
                      required
                      maxLength={39}
                      autoCapitalize="none"
                      autoComplete="organization"
                      spellCheck={false}
                      value={company}
                      onChange={(e) => setCompany(e.target.value)}
                    />
                  </Field>
                  <Button type="submit" variant="secondary" size="lg" block>
                    {t("login.company.continue")}
                  </Button>
                </form>
              )}
            </div>
          )}
        </div>
      </>
    );
  } else if (step.kind === "terms") {
    const document = (page: string) => (
      <a
        href={`https://marscal.io/${page}/`}
        target="_blank"
        rel="noopener noreferrer"
        hrefLang="en"
      >
        {t(page === "terms" ? "login.signup.document" : `login.signup.${page}`)}
        <span className="sr-only"> ({t("legal.english")})</span>
      </a>
    );
    content = (
      <>
        <header className="login-head">
          <h1>{title}</h1>
          <p className="login-lead">{t("login.signup.terms", { email: email.trim() })}</p>
        </header>
        <div className="login-body">
          {messageSlot}
          <p className="login-lead">
            {t("login.signup.accept")} {document("terms")} {t("login.signup.and")}
            {document("dpa")}. {t("login.signup.privacyLead")}
            {document("privacy")}.
          </p>
          <Button
            variant="primary"
            size="lg"
            block
            loading={busy}
            autoFocus
            onClick={() => void verifyCode(step.code, step.version)}
          >
            {t("login.signup.submit")}
          </Button>
          <Button variant="ghost" block disabled={busy} onClick={() => restart()}>
            {t("login.code.changeEmail")}
          </Button>
        </div>
      </>
    );
  } else if (step.kind === "code") {
    content = (
      <>
        <header className="login-head">
          <h1>{title}</h1>
          <p className="login-lead login-sent">
            <span>{t("login.code.sentTo")}</span>{" "}
            <span className="login-chip">
              <span className="login-chip-email" title={email.trim()}>
                {email.trim()}
              </span>
              <button
                type="button"
                className="link-btn"
                onClick={() => restart()}
                disabled={busy}
                aria-label={t("login.code.changeEmail")}
              >
                {t("login.code.change")}
              </button>
            </span>
          </p>
          <p className="login-lead">{t("login.code.expires")}</p>
        </header>
        <form
          className="login-body"
          onSubmit={(e) => {
            e.preventDefault();
            void verifyCode(code);
          }}
        >
          <CodeCells
            value={code}
            onChange={(v) => {
              setCode(v);
              if (message?.tone === "danger") setMessage(null);
            }}
            onComplete={(v) => void verifyCode(v)}
            label={t("login.code.label")}
            invalid={message?.tone === "danger" && code.length === 0}
            busy={busy}
            shake={rejections}
            focusSignal={resends}
            autoFocus
          />
          {messageSlot}
          <Button
            type="submit"
            variant="primary"
            size="lg"
            block
            loading={busy}
            disabled={code.length !== 6}
          >
            {busy ? t("login.code.verifying") : t("login.code.submit")}
          </Button>
          <div className="login-help-row">
            <span>{t("login.code.spam")}</span>
            <button
              type="button"
              className="login-resend"
              onClick={() => void sendCode(true)}
              disabled={busy || cooldown > 0}
            >
              <Icon name="refresh" size={12} />
              <span>
                {cooldown > 0
                  ? around(
                      t,
                      "login.code.resendIn",
                      "seconds",
                      <span className="login-count">
                        {t("login.code.seconds", { seconds: cooldown })}
                      </span>,
                    )
                  : t("login.code.resend")}
              </span>
            </button>
          </div>
        </form>
      </>
    );
  } else {
    const { methods } = step;
    const lead = methods.passkey
      ? t("login.mfa.subtitlePasskey")
      : methods.totp
        ? t("login.mfa.subtitle")
        : t("login.mfa.subtitleRecovery");
    content = (
      <>
        <header className="login-head">
          <p className="login-meta">
            <Icon name="lock" size={12} />
            {t("login.mfa.overline")}
          </p>
          <h1>{title}</h1>
          <p className="login-lead">{lead}</p>
        </header>
        <div className="login-body">
          {messageSlot}
          <ul className="login-methods" aria-label={t("login.mfa.methods")}>
            {methods.passkey && (
              <li className="login-method recommended">
                <button
                  type="button"
                  className="login-method-head"
                  onClick={() => void signInWithPasskey()}
                  disabled={busy}
                  aria-busy={waitingPasskey || undefined}
                  // biome-ignore lint/a11y/noAutofocus: the recommended way forward on a new step; it only opens the prompt when pressed
                  autoFocus
                >
                  <span className="login-method-icon ink" aria-hidden="true">
                    {waitingPasskey ? (
                      <span className="spinner" />
                    ) : (
                      <Icon name="fingerprint" size={20} />
                    )}
                  </span>
                  <span className="login-method-text">
                    <span className="login-method-title">
                      {t("login.mfa.passkey")}
                      <Badge>{t("login.mfa.recommended")}</Badge>
                    </span>
                    <span className="login-method-meta" aria-live="polite">
                      {waitingPasskey ? t("login.mfa.waiting") : t("login.mfa.passkeyHint")}
                    </span>
                  </span>
                  <Icon name="chevronRight" />
                </button>
              </li>
            )}
            {methods.totp && (
              <CodeMethodRow
                icon="smartphone"
                title={t("login.mfa.authenticator")}
                hint={t("login.mfa.authenticatorHint")}
                open={codeMethod === "totp"}
                onToggle={() => chooseCodeMethod("totp")}
                disabled={busy && codeMethod !== "totp"}
              >
                <form
                  className="login-method-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void verifyMfaCode(mfaCode);
                  }}
                >
                  <CodeCells
                    value={mfaCode}
                    onChange={(v) => {
                      setMfaCode(v);
                      if (message?.tone === "danger") setMessage(null);
                    }}
                    onComplete={(v) => void verifyMfaCode(v)}
                    label={t("login.mfa.codeLabel")}
                    invalid={message?.tone === "danger" && mfaCode.length === 0}
                    busy={busy}
                    shake={rejections}
                    autoFocus
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    block
                    loading={busy}
                    disabled={mfaCode.length !== 6}
                  >
                    {busy ? t("login.code.verifying") : t("login.mfa.submit")}
                  </Button>
                </form>
              </CodeMethodRow>
            )}
            <CodeMethodRow
              icon="key"
              title={t("login.mfa.recovery")}
              hint={t("login.mfa.recoveryHint")}
              open={codeMethod === "recovery"}
              onToggle={() => chooseCodeMethod("recovery")}
              disabled={busy && codeMethod !== "recovery"}
            >
              <form
                className="login-method-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void verifyMfaCode(mfaCode);
                }}
              >
                <Input
                  className="mono"
                  aria-label={t("login.mfa.recoveryLabel")}
                  value={mfaCode}
                  maxLength={20}
                  autoComplete="one-time-code"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="abcd-efgh"
                  invalid={message?.tone === "danger"}
                  readOnly={busy}
                  autoFocus
                  onChange={(e) => {
                    const next = e.target.value;
                    setMfaCode(next);
                    if (message?.tone === "danger") setMessage(null);
                    // An authenticator code typed here works too.
                    if (/^\d{6}$/.test(next.trim()) && next !== mfaCode) void verifyMfaCode(next);
                  }}
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  block
                  loading={busy}
                  disabled={mfaCode.trim().length < 6}
                >
                  {busy ? t("login.code.verifying") : t("login.mfa.submit")}
                </Button>
              </form>
            </CodeMethodRow>
          </ul>
          <button type="button" className="login-back" onClick={() => restart()} disabled={busy}>
            <Icon name="chevronLeft" size={14} />
            {t("login.mfa.startOver")}
          </button>
        </div>
      </>
    );
  }

  const host = typeof window === "undefined" ? "" : window.location.host;
  const source = config?.sourceUrl ? (
    <a className="login-source" href={config.sourceUrl} target="_blank" rel="noreferrer">
      {t("login.panel.source")}
      <Icon name="external" size={14} />
    </a>
  ) : null;

  return (
    <div className="login">
      <aside className="login-panel">
        <div className="login-panel-top">
          <Wordmark size={24} />
          {host && (
            <span className="login-host" title={t("login.panel.address")}>
              <span className="login-host-dot" aria-hidden="true" />
              <span className="sr-only">{t("login.panel.address")}: </span>
              {host}
            </span>
          )}
        </div>
        <div className="login-hero" aria-hidden="true">
          <span className="login-glow" />
          <span className="login-orbit outer" />
          <span className="login-orbit inner" />
          <img className="login-symbol" src={SYMBOL_SRC} width={200} height={200} alt="" />
          <span className="login-moon" />
        </div>
        <div className="login-panel-copy">
          <p className="login-panel-title">{t("login.panel.title")}</p>
          <p className="login-panel-lead">
            {org
              ? t("login.panel.leadOrg", { org })
              : t(config?.shared ? "login.panel.leadCloud" : "login.panel.lead")}
          </p>
        </div>
        <div className="login-panel-foot">
          <span>{t("login.panel.byline")}</span>
          {source}
        </div>
      </aside>

      <main className="login-main">
        <div className="login-form" key={step.kind}>
          {content}
        </div>
        <footer className="login-footer">
          {(sso || emailLogin) && (
            <p className="login-trouble">
              <Icon name="info" size={14} />
              {org
                ? t("login.helpOrg", { org })
                : t(config?.shared ? "login.helpCloud" : "login.help")}
            </p>
          )}
          <p className="login-legal">
            <span>{t("login.panel.byline")}</span>
            {source}
          </p>
          <CloudLegalLinks />
        </footer>
      </main>
    </div>
  );
}

/**
 * Six code cells drawn over the kit's single code field, so typing, paste and
 * one-time-code autofill keep working. The cells are decoration only.
 */
function CodeCells({
  value,
  onChange,
  onComplete,
  label,
  invalid,
  busy,
  shake,
  focusSignal = 0,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  onComplete: (v: string) => void;
  label: string;
  invalid?: boolean;
  busy?: boolean;
  shake: number;
  /** Focuses the field again whenever this number grows. */
  focusSignal?: number;
  autoFocus?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusSignal > 0) root.current?.querySelector("input")?.focus();
  }, [focusSignal]);
  const active = Math.min(value.length, 5);
  const cell = (i: number) => (
    <span key={i} className={`login-cell${i === active ? " active" : ""}`}>
      {value[i] ?? ""}
    </span>
  );
  return (
    <div ref={root} className={`login-otp${invalid ? " invalid" : ""}${busy ? " busy" : ""}`}>
      <div
        key={shake}
        className={`login-otp-cells${invalid && shake > 0 ? " shake" : ""}`}
        aria-hidden="true"
      >
        {[0, 1, 2].map(cell)}
        <span className="login-otp-sep" />
        {[3, 4, 5].map(cell)}
      </div>
      <CodeInput
        value={value}
        onChange={onChange}
        onComplete={onComplete}
        label={label}
        invalid={invalid}
        autoFocus={autoFocus}
      />
    </div>
  );
}

/** A second factor that opens inline into its code form. */
function CodeMethodRow({
  icon,
  title,
  hint,
  open,
  onToggle,
  disabled,
  children,
}: {
  icon: IconName;
  title: string;
  hint: string;
  open: boolean;
  onToggle: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <li className={`login-method${open ? " open" : ""}`}>
      <button
        type="button"
        className="login-method-head"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        disabled={disabled}
      >
        <span className="login-method-icon" aria-hidden="true">
          <Icon name={icon} size={20} />
        </span>
        <span className="login-method-text">
          <span className="login-method-title">{title}</span>
          <span className="login-method-meta">{hint}</span>
        </span>
        <Icon name="chevronRight" className="login-method-chevron" />
      </button>
      {open && (
        <div className="login-method-panel" id={id}>
          {children}
        </div>
      )}
    </li>
  );
}
