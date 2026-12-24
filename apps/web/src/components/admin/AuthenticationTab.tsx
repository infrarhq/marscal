import type { AuthenticationOverview, SsoProvider } from "@marscal/contracts";
import { type ReactNode, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ApiError, api } from "../../api";
import { type TFunction, useT } from "../../i18n";
import { useMe, useSession } from "../../session";
import { Icon } from "../icons";
import {
  Alert,
  Button,
  buttonClass,
  Card,
  CodeInput,
  CopyButton,
  ErrorNote,
  Field,
  Input,
  KeyValue,
  Skeleton,
  StatusDot,
  useConfirm,
  useLoad,
  useToast,
} from "../ui";
import "./admin.css";
import { FormSection } from "./FormSection";

const FORM_ID = "adm-sso-form";

const defaults: SsoProvider = {
  providerName: "",
  issuer: "",
  clientId: "",
  tokenEndpointAuthMethod: "client_secret_post",
  scopes: "openid email profile",
  groupsClaim: "groups",
  adminGroups: [],
};
function providerFields(c: SsoProvider): SsoProvider {
  return {
    providerName: c.providerName,
    issuer: c.issuer,
    clientId: c.clientId,
    tokenEndpointAuthMethod: c.tokenEndpointAuthMethod,
    scopes: c.scopes,
    groupsClaim: c.groupsClaim,
    adminGroups: c.adminGroups,
  };
}

export function authenticationError(t: TFunction, error: unknown) {
  if (error instanceof ApiError) {
    const text = t(`auth.error.${error.code}`);
    if (text !== `auth.error.${error.code}`) return text;
  }
  return error instanceof Error ? error.message : t("auth.error.generic");
}

/** Verify the signed in person's email, so they can sign in when the SSO provider is down. */
export function EmailRecovery({
  ready,
  available,
  email,
  onVerified,
}: {
  ready: boolean;
  available: boolean;
  email: string;
  onVerified?: () => void | Promise<void>;
}) {
  const t = useT();
  const { refresh } = useSession();
  const toast = useToast();
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState<"send" | "verify" | null>(null);
  const [error, setError] = useState("");
  async function run(verify: boolean, value = code) {
    setBusy(verify ? "verify" : "send");
    setError("");
    try {
      if (verify) {
        await api.recoveryVerify(value);
        await refresh();
        await onVerified?.();
        toast(t("auth.recovery.ready", { email }), "success");
      } else {
        await api.recoveryStart();
        setCode("");
        setSent(true);
      }
    } catch (e) {
      setError(authenticationError(t, e));
    } finally {
      setBusy(null);
    }
  }

  if (ready)
    return (
      <div className="adm-recovery">
        <StatusDot tone="success">{t("auth.recovery.ready", { email })}</StatusDot>
      </div>
    );
  return (
    <div className="adm-recovery">
      <p className="text-2">{t("auth.recovery.description", { email })}</p>
      <ErrorNote error={error} />
      {!available ? (
        <p className="muted small">{t("auth.recovery.unavailable")}</p>
      ) : (
        <>
          {sent && (
            <form
              className="adm-recovery-code"
              onSubmit={(e) => {
                e.preventDefault();
                void run(true);
              }}
            >
              <Field label={t("auth.recovery.code")} hint={t("auth.recovery.sent", { email })}>
                <CodeInput
                  value={code}
                  onChange={setCode}
                  onComplete={(v) => void run(true, v)}
                  label={t("auth.recovery.code")}
                  disabled={busy !== null}
                  autoFocus
                />
              </Field>
              <div className="adm-actions">
                <Button
                  type="submit"
                  variant="primary"
                  loading={busy === "verify"}
                  disabled={busy !== null || code.length !== 6}
                >
                  {t("auth.recovery.verify")}
                </Button>
                <Button
                  variant="ghost"
                  loading={busy === "send"}
                  disabled={busy !== null}
                  onClick={() => void run(false)}
                >
                  {t("auth.recovery.resend")}
                </Button>
              </div>
            </form>
          )}
          {!sent && (
            <div className="adm-actions">
              <Button
                icon="mail"
                loading={busy === "send"}
                disabled={busy !== null}
                onClick={() => void run(false)}
              >
                {t("auth.recovery.start")}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Settings › Profile: connect your own account to company SSO, with email recovery. */
export function SsoAccountCard() {
  const me = useMe();
  const { config } = useSession();
  const t = useT();
  const [params] = useSearchParams();
  const recovery = useLoad(() => api.emailRecovery());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!config?.providerName && me.authMethod === "email") return null;
  const provider = config?.providerName ?? "SSO";
  async function connect() {
    setBusy(true);
    setError("");
    try {
      window.location.assign((await api.linkSso()).url);
    } catch (e) {
      setError(authenticationError(t, e));
      setBusy(false);
    }
  }
  // Linking needs a recent email verification when recovery is possible.
  const needsFresh = Boolean(recovery.data?.available && !recovery.data.fresh);
  return (
    <Card title={t("auth.account.title")}>
      <div className="adm-recovery">
        {params.get("ssoError") && <ErrorNote error={t("auth.error.identity")} />}
        <ErrorNote error={error} />
        {me.ssoLinked ? (
          <StatusDot tone="success">{t("auth.account.connected", { provider })}</StatusDot>
        ) : (
          <p className="text-2">{t("auth.account.description", { provider })}</p>
        )}
        {config?.providerName && !me.ssoLinked && (
          <div className="adm-actions">
            <span title={needsFresh ? t("auth.recovery.freshHint") : undefined}>
              <Button
                icon="link"
                loading={busy}
                disabled={busy || needsFresh}
                onClick={() => void connect()}
              >
                {t("auth.account.connect")}
              </Button>
            </span>
            {needsFresh && <span className="muted small">{t("auth.recovery.freshHint")}</span>}
          </div>
        )}
        {recovery.data && (me.authMethod === "sso" || !me.ssoLinked) && (
          <div className="adm-recovery-nested">
            <h4 className="overline">{t("auth.recovery.title")}</h4>
            <EmailRecovery
              ready={recovery.data.ready && recovery.data.fresh}
              available={recovery.data.available}
              email={me.email}
              onVerified={recovery.reload}
            />
          </div>
        )}
      </div>
    </Card>
  );
}

/** One SCIM token per organisation, shown once. Only where the service manages it. */
function Provisioning({ canConfigure }: { canConfigure: boolean }) {
  const t = useT();
  const confirm = useConfirm();
  const { data, setData } = useLoad(() => api.scim());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!data?.managed || (!canConfigure && !data.enabled)) return null;

  async function change(action: "create" | "revoke") {
    if (
      data?.enabled &&
      !(await confirm({
        title: t(action === "create" ? "auth.scim.replace" : "auth.scim.revoke"),
        message: t(action === "create" ? "auth.scim.replaceReview" : "auth.scim.revokeReview"),
        confirmLabel: t(action === "create" ? "auth.scim.replace" : "auth.scim.revoke"),
        danger: true,
      }))
    )
      return;
    setBusy(true);
    setError("");
    try {
      setData(await (action === "create" ? api.createScimToken() : api.revokeScimToken()));
    } catch (e) {
      setError(authenticationError(t, e));
    } finally {
      setBusy(false);
    }
  }

  const copyable = (label: string, value: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <Input
        readOnly
        value={value}
        suffix={
          <CopyButton
            text={value}
            iconOnly
            variant="ghost"
            label={`${t("auth.scim.copy")}: ${label}`}
          />
        }
      />
    </Field>
  );
  return (
    <FormSection title={t("auth.scim.title")} description={t("auth.scim.description")}>
      <ErrorNote error={error} />
      <StatusDot tone={data.enabled ? "success" : undefined}>
        {t(data.enabled ? "auth.scim.on" : "auth.scim.off")}
      </StatusDot>
      {copyable(t("auth.scim.url"), data.url)}
      {data.token && copyable(t("auth.scim.token"), data.token, t("auth.scim.tokenHint"))}
      <div className="adm-actions">
        {canConfigure && (
          <Button loading={busy} onClick={() => void change("create")}>
            {t(data.enabled ? "auth.scim.replace" : "auth.scim.create")}
          </Button>
        )}
        {data.enabled && (
          <Button variant="ghost" disabled={busy} onClick={() => void change("revoke")}>
            {t("auth.scim.revoke")}
          </Button>
        )}
      </div>
    </FormSection>
  );
}

type Action = "save" | "test" | "activate" | "disable";

/** Organisation › Authentication: organisation managed SSO (OpenID Connect). */
export function AuthenticationTab() {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const { refresh } = useSession();
  const [params] = useSearchParams();
  const { data, error, setData, reload } = useLoad(() => api.authentication());
  const [groupsText, setGroupsText] = useState("");
  const [form, setForm] = useState<SsoProvider>(defaults);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState<Action | null>(null);
  const [actionError, setActionError] = useState("");
  useEffect(() => {
    if (data) {
      const c = data.draft ?? data.active;
      setForm(c ? providerFields(c) : defaults);
      setGroupsText(c?.adminGroups.join(", ") ?? "");
      setSecret("");
    }
  }, [data]);

  if (!data)
    return (
      <div className="adm-auth">
        {error ? (
          <ErrorNote title={t("auth.loadError")} error={error} onRetry={() => void reload()} />
        ) : (
          <AuthSkeleton />
        )}
      </div>
    );

  const current: AuthenticationOverview = data;
  const draft = current.draft;
  const active = current.active;
  const dirty =
    !!secret || JSON.stringify(form) !== JSON.stringify(draft ? providerFields(draft) : defaults);
  // Unchanged from what is saved (the draft, else the active provider): with
  // only an active provider, saving starts a new draft from its settings.
  const pristine =
    !secret &&
    JSON.stringify(form) ===
      JSON.stringify(draft ? providerFields(draft) : active ? providerFields(active) : defaults);
  const recoveryOk = current.emailRecoveryReady && current.emailVerificationFresh;
  const disabled = busy !== null;

  async function run(action: Action) {
    if (
      action === "activate" &&
      !(await confirm({
        title: t("auth.activateTitle"),
        message: t("auth.activateReview"),
        confirmLabel: t("auth.activate"),
        danger: false,
      }))
    )
      return;
    if (
      action === "disable" &&
      !(await confirm({
        title: t("auth.disableTitle"),
        message: t("auth.disableReview"),
        confirmLabel: t("auth.disable"),
        danger: true,
      }))
    )
      return;
    setBusy(action);
    setActionError("");
    try {
      if (action === "save") {
        setData(
          await api.saveSsoDraft({
            ...form,
            revision: current.revision,
            ...(draft?.id ? { secretFromDraftId: draft.id } : {}),
            ...(secret ? { clientSecret: secret } : {}),
          }),
        );
        toast(t("auth.saved"), "success");
      }
      if (action === "test" && draft?.id) {
        window.location.assign((await api.testSsoDraft(draft.id)).url);
        return;
      }
      if (action === "activate" && draft?.id) {
        setData(await api.activateSso(draft.id));
        await refresh();
        toast(t("auth.activated"), "success");
      }
      if (action === "disable") {
        setData(await api.disableSso());
        await refresh();
        toast(t("auth.disabled"), "success");
      }
    } catch (e) {
      setActionError(authenticationError(t, e));
      if (e instanceof ApiError && ["sso_draft_expired", "sso_changed"].includes(e.code))
        await reload();
    } finally {
      setBusy(null);
    }
  }

  const callbackError = params.get("ssoError");
  const callbackText =
    callbackError && t(`auth.error.${callbackError}`) !== `auth.error.${callbackError}`
      ? t(`auth.error.${callbackError}`)
      : t("auth.error.generic");

  const tested = Boolean(draft?.tested) && !dirty;
  const testReason = !draft ? t("auth.reason.saveFirst") : dirty ? t("auth.reason.saveFirst") : "";
  const activateReason = !draft
    ? t("auth.reason.saveFirst")
    : dirty
      ? t("auth.reason.saveFirst")
      : !draft.tested
        ? t("auth.reason.testFirst")
        : !recoveryOk && current.emailRecoveryAvailable
          ? t("auth.reason.recoveryFirst")
          : "";
  const disableReason = recoveryOk ? "" : t("auth.disableHint");

  return (
    <div className="adm-auth">
      {callbackError && <ErrorNote error={callbackText} />}
      <ErrorNote error={actionError} />

      <FormSection title={t("auth.title")} description={t("auth.description")}>
        <KeyValue
          items={[
            {
              label: t("auth.status"),
              value: active ? (
                <StatusDot tone="success">
                  {t("auth.status.active", { provider: active.providerName })}
                </StatusDot>
              ) : (
                <StatusDot>{t("auth.status.none")}</StatusDot>
              ),
            },
            ...(active
              ? [
                  {
                    label: t("auth.issuer"),
                    value: <span className="mono adm-break">{active.issuer}</span>,
                  },
                ]
              : []),
            ...(draft
              ? [
                  {
                    label: t("auth.draft"),
                    value: draft.tested ? (
                      <StatusDot tone="success">
                        {t("auth.draft.tested", { provider: draft.providerName })}
                      </StatusDot>
                    ) : (
                      <StatusDot tone="warning">
                        {t("auth.draft.untested", { provider: draft.providerName })}
                      </StatusDot>
                    ),
                  },
                ]
              : []),
          ]}
        />
        <p className="muted small">{t("auth.optional")}</p>
      </FormSection>

      <FormSection title={t("auth.recovery.title")} description={t("auth.recovery.freshHint")}>
        <EmailRecovery
          ready={recoveryOk}
          available={current.emailRecoveryAvailable}
          email={current.recoveryEmail}
          onVerified={reload}
        />
      </FormSection>

      <Provisioning canConfigure={current.canConfigure} />

      {current.canConfigure ? (
        <FormSection title={t("auth.configure")} description={t("auth.instructions")}>
          <form
            id={FORM_ID}
            className="adm-sso-form"
            aria-label={t("auth.configure")}
            onSubmit={(e) => {
              e.preventDefault();
              void run("save");
            }}
          >
            <Alert tone="info">{t("auth.verifiedHint")}</Alert>
            <Field label={t("auth.callback")} hint={t("auth.callbackHint")}>
              <Input
                readOnly
                value={current.callbackUrl}
                suffix={
                  <CopyButton
                    text={current.callbackUrl}
                    iconOnly
                    variant="ghost"
                    label={t("auth.copyCallback")}
                  />
                }
              />
            </Field>
            <Field label={t("auth.provider")}>
              <Input
                value={form.providerName}
                onChange={(e) => setForm({ ...form, providerName: e.target.value })}
                placeholder="Authentik, Microsoft Entra, Okta…"
                required
                maxLength={80}
                disabled={disabled}
              />
            </Field>
            <Field label={t("auth.issuer")} hint={t("auth.issuerHint")}>
              <Input
                type="url"
                value={form.issuer}
                onChange={(e) => setForm({ ...form, issuer: e.target.value })}
                placeholder="https://identity.example.com"
                required
                maxLength={2000}
                disabled={disabled}
              />
            </Field>
            <div className="adm-form-pair">
              <Field label={t("auth.clientId")} hint={t("auth.clientIdHint")}>
                <Input
                  value={form.clientId}
                  onChange={(e) => setForm({ ...form, clientId: e.target.value })}
                  required
                  maxLength={500}
                  disabled={disabled}
                  autoComplete="off"
                />
              </Field>
              <Field
                label={t("auth.secret")}
                hint={t(active?.secretSet ? "auth.secretKeep" : "auth.secretHint")}
              >
                <Input
                  type="password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  maxLength={4000}
                  autoComplete="new-password"
                  disabled={disabled}
                  required={!active?.secretSet && !draft?.secretSet}
                />
              </Field>
            </div>
            <details className="adm-disclosure">
              <summary>
                <Icon name="chevronRight" size={14} />
                {t("auth.advanced")}
              </summary>
              <div className="adm-disclosure-body">
                <Field label={t("auth.clientAuthMethod")} hint={t("auth.clientAuthHint")}>
                  <select
                    value={form.tokenEndpointAuthMethod}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        tokenEndpointAuthMethod: e.target
                          .value as SsoProvider["tokenEndpointAuthMethod"],
                      })
                    }
                    disabled={disabled}
                  >
                    <option value="client_secret_post">Client secret POST</option>
                    <option value="client_secret_basic">Client secret Basic</option>
                  </select>
                </Field>
                <div className="adm-form-pair">
                  <Field label={t("auth.scopes")}>
                    <Input
                      className="mono"
                      value={form.scopes}
                      onChange={(e) => setForm({ ...form, scopes: e.target.value })}
                      required
                      maxLength={500}
                      disabled={disabled}
                    />
                  </Field>
                  <Field label={t("auth.groupsClaim")} optional>
                    <Input
                      className="mono"
                      value={form.groupsClaim}
                      onChange={(e) => setForm({ ...form, groupsClaim: e.target.value })}
                      maxLength={120}
                      disabled={disabled}
                    />
                  </Field>
                </div>
                <Field label={t("auth.adminGroups")} hint={t("auth.adminGroupsHint")} optional>
                  <Input
                    value={groupsText}
                    onChange={(e) => {
                      setGroupsText(e.target.value);
                      setForm({
                        ...form,
                        adminGroups: [
                          ...new Set(
                            e.target.value
                              .split(",")
                              .map((v) => v.trim())
                              .filter(Boolean),
                          ),
                        ],
                      });
                    }}
                    maxLength={6000}
                    disabled={disabled}
                  />
                </Field>
              </div>
            </details>
          </form>

          <ol className="adm-sso-steps" aria-label={t("auth.steps")}>
            <Step
              n={1}
              done={Boolean(draft) && !dirty}
              title={t("auth.step.save")}
              detail={
                !pristine
                  ? t("auth.step.unsaved")
                  : draft
                    ? t("auth.step.saved")
                    : active
                      ? t("auth.step.saveActive")
                      : t("auth.step.saveHint")
              }
              action={
                <Button
                  type="submit"
                  form={FORM_ID}
                  variant={pristine ? "secondary" : "primary"}
                  size="sm"
                  loading={busy === "save"}
                  disabled={disabled || !dirty}
                  title={dirty ? undefined : t("auth.reason.noChanges")}
                >
                  {t("auth.save")}
                </Button>
              }
            />
            <Step
              n={2}
              done={tested}
              title={t("auth.step.test")}
              detail={
                draft && !dirty
                  ? `${t(tested ? "auth.testPassed" : "auth.testNeeded")} ${t("auth.testHint")}`
                  : t("auth.testHint")
              }
              reason={testReason}
              action={
                <Button
                  size="sm"
                  icon="external"
                  loading={busy === "test"}
                  disabled={disabled || Boolean(testReason)}
                  onClick={() => void run("test")}
                >
                  {t("auth.test")}
                </Button>
              }
            />
            <Step
              n={3}
              done={false}
              title={t("auth.step.activate")}
              detail={t("auth.step.activateHint")}
              reason={activateReason}
              action={
                <Button
                  variant={activateReason ? "secondary" : "primary"}
                  size="sm"
                  loading={busy === "activate"}
                  disabled={disabled || Boolean(activateReason)}
                  onClick={() => void run("activate")}
                >
                  {t("auth.activate")}
                </Button>
              }
            />
          </ol>
        </FormSection>
      ) : (
        <FormSection title={t("auth.configure")}>
          <Alert
            tone="info"
            title={t("auth.teamRequiredTitle")}
            action={
              <Link className={buttonClass({ size: "sm" })} to="/app/billing">
                {t("plan.title")}
              </Link>
            }
          >
            {t("auth.teamRequired")}
          </Alert>
        </FormSection>
      )}

      {active && (
        <FormSection title={t("auth.disableTitle")} description={t("auth.disableHint")}>
          <div className="adm-actions">
            <span title={disableReason || undefined}>
              <Button
                variant="danger"
                icon="lock"
                loading={busy === "disable"}
                disabled={disabled || Boolean(disableReason)}
                onClick={() => void run("disable")}
              >
                {t("auth.disable")}
              </Button>
            </span>
            {disableReason && <span className="muted small">{disableReason}</span>}
          </div>
        </FormSection>
      )}
    </div>
  );
}

/** One step of the SSO setup: number or check, what it does, why it waits, its button. */
function Step({
  n,
  done,
  title,
  detail,
  reason,
  action,
}: {
  n: number;
  done: boolean;
  title: ReactNode;
  detail: ReactNode;
  /** Why the step cannot run yet; shown instead of nothing when its button is disabled. */
  reason?: string;
  action: ReactNode;
}) {
  return (
    <li className={`adm-sso-step${done ? " is-done" : ""}`}>
      <span className="adm-sso-step-mark" aria-hidden="true">
        {done ? <Icon name="check" size={14} /> : <span className="figure-s">{n}</span>}
      </span>
      <div className="adm-sso-step-text">
        <span className="adm-sso-step-title">{title}</span>
        <span className="muted small">{detail}</span>
        {reason && <span className="adm-sso-step-reason small">{reason}</span>}
      </div>
      <span className="adm-sso-step-action" title={reason || undefined}>
        {action}
      </span>
    </li>
  );
}

function AuthSkeleton() {
  return (
    <div aria-busy="true">
      {[2, 1, 4].map((fields, s) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
        <section key={s} className="adm-form-section">
          <div className="adm-form-section-head">
            <Skeleton width={140} height={16} />
            <Skeleton width="80%" height={12} />
          </div>
          <div className="adm-form-section-body">
            {Array.from({ length: fields }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
              <div key={i} className="stack-sm">
                <Skeleton width={140} height={12} />
                <Skeleton height={36} radius={8} />
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
