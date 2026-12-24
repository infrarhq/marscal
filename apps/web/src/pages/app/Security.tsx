import type { Passkey } from "@marscal/contracts";
import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import { DateTime } from "luxon";
import { useCallback, useEffect, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { api } from "../../api";
import { Icon, type IconName } from "../../components/icons";
import { RecoveryCodesDialog } from "../../components/security/RecoveryCodesDialog";
import { TotpDialog } from "../../components/security/TotpDialog";
import { apiErrorText } from "../../components/teams/util";
import {
  Badge,
  Button,
  Dialog,
  ErrorNote,
  errorMessage,
  Field,
  Input,
  OverflowMenu,
  Skeleton,
  StatusDot,
  useAction,
  useConfirm,
  useLoad,
  useToast,
} from "../../components/ui";
import { type TFunction, useT } from "../../i18n";
import { timeFormat } from "../../lib/time";
import { defaultPasskeyName, passkeyCancelled, passkeyErrorKey } from "../../lib/webauthn";
import { useMe, useSession } from "../../session";
import "../../components/security/security.css";

/** The server issues ten recovery codes at a time. */
const RECOVERY_TOTAL = 10;
const LOW_RECOVERY_CODES = 3;

/** Error text when removing a factor, with the instance rule spelled out. */
function removeErrorText(t: TFunction, err: unknown): string {
  return apiErrorText(t, err, { two_factor_required: "security.error.lastFactorRequired" });
}

/** A device glyph guessed from the passkey name; the fingerprint when unsure. */
function deviceIcon(name: string): IconName {
  const n = name.toLowerCase();
  if (/yubi|security key|titan|solokey|nitrokey|\bkey\b|chiave/.test(n)) return "key";
  if (/iphone|android|pixel|galaxy|phone|telefono|smartphone|ipad|tablet/.test(n))
    return "smartphone";
  if (/mac|windows|linux|chromebook|laptop|desktop|pc\b|portatile|computer/.test(n))
    return "monitor";
  return "fingerprint";
}

/** Dates in the viewer's zone and clock: "12 Jun 2025", "Today 08:41". */
function useWhen() {
  const t = useT();
  const me = useMe();
  return useCallback(
    (iso: string, withTime: boolean) => {
      const d = DateTime.fromISO(iso).setZone(me.timezone);
      const now = DateTime.now().setZone(me.timezone);
      const time = d.toFormat(timeFormat(me.timeFormat === 12));
      const full = `${d.toFormat("cccc d LLLL yyyy")}, ${time}`;
      if (withTime && d.hasSame(now, "day"))
        return { text: t("security.passkeys.today", { time }), full };
      if (withTime && d.hasSame(now.minus({ days: 1 }), "day"))
        return { text: t("security.passkeys.yesterday", { time }), full };
      return { text: d.toFormat("d LLL yyyy"), full };
    },
    [t, me.timezone, me.timeFormat],
  );
}

function RenameDialog({
  passkey,
  onClose,
  onRenamed,
}: {
  passkey: Passkey;
  onClose: () => void;
  onRenamed: (p: Passkey) => void;
}) {
  const t = useT();
  const when = useWhen();
  const [name, setName] = useState(passkey.name);
  const [touched, setTouched] = useState(false);
  const { busy, error, run } = useAction();
  const valid = name.trim().length > 0;

  async function submit() {
    setTouched(true);
    if (!valid) return;
    const saved = await run(() => api.renamePasskey(passkey.id, { name: name.trim() }));
    if (saved) onRenamed(saved);
  }

  return (
    <Dialog
      size="sm"
      title={t("security.passkeys.renameTitle")}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button
            type="submit"
            form="passkey-rename"
            variant="primary"
            loading={busy}
            disabled={!valid}
          >
            {busy ? t("action.saving") : t("action.save")}
          </Button>
        </>
      }
    >
      <form
        id="passkey-rename"
        className="stack-lg"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="sec-rename-head">
          <span className="icon-tile">
            <Icon name={deviceIcon(name || passkey.name)} size={16} />
          </span>
          <div className="grow">
            <span className="strong truncate">{passkey.name}</span>
            <span className="xsmall muted">
              {t("security.passkeys.createdAgo", { when: when(passkey.createdAt, false).text })}
            </span>
          </div>
        </div>
        <ErrorNote error={error} />
        <Field
          label={t("security.passkeys.name")}
          hint={t("security.passkeys.nameHint")}
          error={touched && !valid ? t("security.passkeys.nameRequired") : undefined}
        >
          <Input
            value={name}
            maxLength={60}
            autoFocus
            onChange={(e) => {
              setName(e.target.value);
              setTouched(true);
            }}
          />
        </Field>
      </form>
    </Dialog>
  );
}

/** The headline: on or off, and the chain of steps used to sign in. */
function SecuritySummary({ on }: { on: boolean }) {
  const t = useT();
  const steps: { icon: IconName; label: string; active: boolean; hint?: string }[] = [
    { icon: "mail", label: t("security.chain.email"), active: true },
    { icon: "fingerprint", label: t("security.chain.second"), active: on },
    {
      icon: "lock",
      label: t("security.chain.recovery"),
      active: false,
      hint: on ? t("security.chain.recoveryHint") : t("security.chain.inactive"),
    },
  ];
  return (
    <section className={`card sec-summary ${on ? "on" : "off"}`}>
      <span className="sec-shield" aria-hidden="true">
        <Icon name={on ? "shield" : "alert"} size={22} />
      </span>
      <div className="sec-summary-text">
        <h2>{on ? t("security.status.headlineOn") : t("security.status.headlineOff")}</h2>
        <p>{on ? t("security.status.onBody") : t("security.status.offBody")}</p>
      </div>
      <div className="sec-chain">
        <span className="overline">{t("security.chain.title")}</span>
        <ol>
          {steps.map((s, i) => (
            <li
              key={s.label}
              className={s.active ? "active" : "pending"}
              title={s.hint ?? (s.active ? undefined : t("security.chain.inactive"))}
            >
              <span className="figure-s">{i + 1}</span>
              <Icon name={s.icon} size={14} />
              <span>{s.label}</span>
              {!s.active && <span className="sr-only">{`, ${s.hint}`}</span>}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** Ten segments, one per recovery code: filled while unused. */
function CodesMeter({ left }: { left: number }) {
  const t = useT();
  const low = left < LOW_RECOVERY_CODES;
  return (
    <div className="sec-meter-wrap">
      <span className="sec-meter-label">
        <span className="figure-m">{left}</span>{" "}
        <span className="small muted">
          {t("security.codes.ofTotal", { total: RECOVERY_TOTAL })}
        </span>
        {low && (
          <Badge tone="warning" dot>
            {t("security.codes.low")}
          </Badge>
        )}
      </span>
      <span
        className={`sec-meter${low ? " low" : ""}`}
        role="img"
        aria-label={t("security.codes.meter", { count: left, total: RECOVERY_TOTAL })}
      >
        {Array.from({ length: RECOVERY_TOTAL }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed positional segments
          <span key={i} className={i < left ? "on" : undefined} />
        ))}
      </span>
    </div>
  );
}

/**
 * First run when the instance requires two factor: a focused step inside the
 * sheet (the shell keeps the locked navigation around it).
 */
function EnrollmentSetup({
  step,
  adding,
  webauthn,
  onAddPasskey,
  onSetUpApp,
}: {
  step: 1 | 2;
  adding: boolean;
  webauthn: boolean;
  onAddPasskey: () => void;
  onSetUpApp: () => void;
}) {
  const t = useT();
  return (
    <div className="sec-setup">
      <span className="overline">{t("security.setup.step", { step })}</span>
      <h2>{t("security.setup.title")}</h2>
      <p className="t-lead">{t("security.setup.body")}</p>
      <div className="sec-choices">
        <div className={`sec-choice${webauthn ? "" : " disabled"}`}>
          <div className="sec-choice-head">
            <span className="icon-tile lg">
              <Icon name="fingerprint" size={20} />
            </span>
            <Badge>{t("security.passkeys.recommended")}</Badge>
          </div>
          <h3>{t("security.passkeys.title")}</h3>
          <p>{t("security.setup.passkeyBody")}</p>
          {webauthn ? (
            <>
              <Button variant="primary" block icon="plus" loading={adding} onClick={onAddPasskey}>
                {adding ? t("security.passkeys.adding") : t("security.passkeys.add")}
              </Button>
              {adding && (
                <p className="xsmall muted" aria-live="polite">
                  {t("security.passkeys.addingHint")}
                </p>
              )}
            </>
          ) : (
            <>
              <Button block disabled title={t("security.passkeys.unsupported")}>
                {t("security.passkeys.add")}
              </Button>
              <p className="sec-inline-note">
                <Icon name="info" size={14} />
                <span>{t("security.passkeys.unsupported")}</span>
              </p>
            </>
          )}
        </div>
        <div className="sec-choice">
          <div className="sec-choice-head">
            <span className="icon-tile lg">
              <Icon name="smartphone" size={20} />
            </span>
          </div>
          <h3>{t("security.totp.title")}</h3>
          <p>{t("security.setup.totpBody")}</p>
          <Button
            variant={webauthn ? "secondary" : "primary"}
            block
            onClick={onSetUpApp}
            disabled={adding}
            title={adding ? t("security.totp.waitPasskey") : undefined}
          >
            {t("security.totp.setUp")}
          </Button>
        </div>
      </div>
      <p className="sec-setup-next">
        <Icon name="lock" size={14} />
        {t("security.setup.next")}
      </p>
    </div>
  );
}

/** Setup complete: one of the three brand moments. */
function SetupComplete() {
  const t = useT();
  const navigate = useNavigate();
  // The recovery codes dialog that led here is gone, so focus lands on the outcome.
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <div className="sec-done">
      <span className="sec-done-mark" aria-hidden="true">
        <Icon name="check" size={28} />
      </span>
      <h2 ref={title} tabIndex={-1}>
        {t("security.setup.doneTitle")}
      </h2>
      <p className="t-lead">{t("security.setup.doneBody")}</p>
      <Button variant="primary" size="lg" iconEnd="arrowRight" onClick={() => navigate("/app")}>
        {t("security.setup.go")}
      </Button>
    </div>
  );
}

function SecuritySettings() {
  const t = useT();
  const me = useMe();
  const { refresh } = useSession();
  const toast = useToast();
  const confirm = useConfirm();
  const when = useWhen();
  const passkeys = useLoad(() => api.passkeys());
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<Passkey | null>(null);
  const [totpOpen, setTotpOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [codes, setCodes] = useState<{ codes: string[]; first: boolean } | null>(null);

  const { totp, recoveryCodesLeft, enrollmentRequired } = me.security;
  const factorCount = me.security.passkeys + (totp ? 1 : 0);
  const protectedAccount = factorCount > 0;
  const webauthn = browserSupportsWebAuthn();

  // While the instance requires a first factor, the page is a focused setup;
  // it stays so until the recovery codes are saved, then shows "all set".
  const [enrolling, setEnrolling] = useState(enrollmentRequired);
  useEffect(() => {
    if (enrollmentRequired) setEnrolling(true);
  }, [enrollmentRequired]);

  const closeTotp = useCallback(() => setTotpOpen(false), []);
  const totpAlreadyOn = useCallback(() => {
    setTotpOpen(false);
    void refresh();
  }, [refresh]);

  async function addPasskey() {
    setAdding(true);
    try {
      const optionsJSON = await api.passkeyOptions();
      const response = await startRegistration({ optionsJSON });
      const created = await api.createPasskey(defaultPasskeyName(), response);
      passkeys.setData((list) => [...(list ?? []), created.passkey]);
      if (created.recoveryCodes) setCodes({ codes: created.recoveryCodes, first: true });
      await refresh();
      toast(t("security.passkeys.addedToast", { name: created.passkey.name }), "success");
    } catch (err) {
      if (!passkeyCancelled(err)) {
        const key = passkeyErrorKey(err);
        toast(key ? t(key) : errorMessage(err), "danger");
      }
    } finally {
      setAdding(false);
    }
  }

  async function removePasskey(p: Passkey) {
    const last = factorCount === 1;
    const ok = await confirm({
      title: t("security.passkeys.removeTitle", { name: p.name }),
      message: t("security.passkeys.removeMessage"),
      consequences: last
        ? [
            { icon: "alert", text: t("security.lastFactorWarning") },
            { icon: "mail", text: t("security.lastFactorEmail", { email: me.email }) },
          ]
        : undefined,
      confirmLabel: t("action.remove"),
    });
    if (!ok) return;
    setBusy(p.id);
    try {
      await api.deletePasskey(p.id);
      passkeys.setData((list) => list?.filter((x) => x.id !== p.id));
      await refresh();
      toast(t("security.passkeys.removed", { name: p.name }), "success");
    } catch (err) {
      toast(removeErrorText(t, err), "danger");
    } finally {
      setBusy(null);
    }
  }

  async function removeTotp() {
    const last = factorCount === 1;
    const ok = await confirm({
      title: t("security.totp.removeTitle"),
      message: t("security.totp.removeMessage"),
      consequences: last
        ? [
            { icon: "alert", text: t("security.lastFactorWarning") },
            { icon: "mail", text: t("security.lastFactorEmail", { email: me.email }) },
          ]
        : undefined,
      confirmLabel: t("security.totp.turnOff"),
    });
    if (!ok) return;
    setBusy("totp");
    try {
      await api.deleteTotp();
      await refresh();
      toast(t("security.totp.removed"), "success");
    } catch (err) {
      toast(removeErrorText(t, err), "danger");
    } finally {
      setBusy(null);
    }
  }

  async function totpEnabled(recoveryCodes: string[] | null) {
    setTotpOpen(false);
    if (recoveryCodes) setCodes({ codes: recoveryCodes, first: true });
    await refresh();
    toast(t("security.totp.enabled"), "success");
  }

  async function regenerate() {
    const ok = await confirm({
      title: t("security.codes.regenerateTitle"),
      message: t("security.codes.regenerateMessage"),
      confirmLabel: t("security.codes.regenerate"),
      danger: false,
    });
    if (!ok) return;
    setBusy("codes");
    try {
      const res = await api.regenerateRecoveryCodes();
      setCodes({ codes: res.recoveryCodes, first: false });
      await refresh();
    } catch (err) {
      toast(errorMessage(err), "danger");
    } finally {
      setBusy(null);
    }
  }

  const dialogs = (
    <>
      {renaming && (
        <RenameDialog
          passkey={renaming}
          onClose={() => setRenaming(null)}
          onRenamed={(saved) => {
            passkeys.setData((list) => list?.map((x) => (x.id === saved.id ? saved : x)));
            setRenaming(null);
            toast(t("security.passkeys.renamed"), "success");
          }}
        />
      )}
      {totpOpen && (
        <TotpDialog
          onClose={closeTotp}
          onEnabled={(c) => void totpEnabled(c)}
          onAlreadyEnabled={totpAlreadyOn}
        />
      )}
      {codes && (
        <RecoveryCodesDialog
          codes={codes.codes}
          email={me.email}
          first={codes.first}
          onClose={() => setCodes(null)}
        />
      )}
    </>
  );

  if (enrolling) {
    return (
      <>
        {enrollmentRequired || codes ? (
          <EnrollmentSetup
            step={codes ? 2 : 1}
            adding={adding}
            webauthn={webauthn}
            onAddPasskey={() => void addPasskey()}
            onSetUpApp={() => setTotpOpen(true)}
          />
        ) : (
          <SetupComplete />
        )}
        {dialogs}
      </>
    );
  }

  const count = passkeys.data?.length ?? me.security.passkeys;

  return (
    <>
      <div className="sec-page">
        <p className="sec-lead">{t("security.subtitle", { email: me.email })}</p>

        <SecuritySummary on={protectedAccount} />

        <section className="card sec-card" aria-labelledby="sec-passkeys">
          <div className="sec-card-head">
            <div className="grow">
              <h2 id="sec-passkeys">
                {t("security.passkeys.title")}
                {count > 0 && <span className="figure-s muted">{count}</span>}
                <Badge>{t("security.passkeys.recommended")}</Badge>
              </h2>
              <p>{t("security.passkeys.why")}</p>
              {!webauthn && (
                <p className="sec-inline-note">
                  <Icon name="info" size={14} />
                  <span>{t("security.passkeys.unsupported")}</span>
                </p>
              )}
              {adding && (
                <p className="sec-inline-note" aria-live="polite">
                  <Icon name="fingerprint" size={14} />
                  <span>{t("security.passkeys.addingHint")}</span>
                </p>
              )}
            </div>
            <Button
              size="sm"
              variant={protectedAccount ? "secondary" : "primary"}
              icon="plus"
              loading={adding}
              disabled={!webauthn}
              title={webauthn ? undefined : t("security.passkeys.unsupported")}
              onClick={() => void addPasskey()}
            >
              {adding ? t("security.passkeys.adding") : t("security.passkeys.add")}
            </Button>
          </div>

          {passkeys.error && !passkeys.data ? (
            <div className="sec-card-body">
              <ErrorNote
                title={t("security.passkeys.loadError")}
                error={passkeys.error}
                onRetry={passkeys.reload}
              />
            </div>
          ) : !passkeys.data ? (
            <ul className="sec-rows" aria-busy="true">
              {Array.from({ length: Math.max(1, Math.min(me.security.passkeys, 3)) }, (_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
                <li key={i} className="sec-row">
                  <Skeleton height={36} width={36} radius={8} />
                  <div className="grow stack-sm">
                    <Skeleton height={14} width="40%" />
                    <Skeleton height={12} width="25%" />
                  </div>
                </li>
              ))}
            </ul>
          ) : passkeys.data.length === 0 ? (
            <div className="sec-card-body">
              <p className="sec-empty">
                <Icon name="fingerprint" size={16} />
                <span>{t("security.passkeys.empty")}</span>
              </p>
            </div>
          ) : (
            <ul className="sec-rows">
              {passkeys.data.map((p) => {
                const added = when(p.createdAt, false);
                const used = p.lastUsedAt ? when(p.lastUsedAt, true) : null;
                return (
                  <li key={p.id} className="sec-row passkey">
                    <span className="icon-tile">
                      <Icon name={deviceIcon(p.name)} size={16} />
                    </span>
                    <div className="sec-row-main">
                      <span className="sec-row-title">
                        <span className="truncate">{p.name}</span>
                        {p.backedUp && (
                          <Badge title={t("security.passkeys.syncedHint")}>
                            {t("security.passkeys.synced")}
                          </Badge>
                        )}
                      </span>
                      <span className="sec-row-sub">
                        {p.backedUp
                          ? t("security.passkeys.syncedShort")
                          : t("security.passkeys.deviceBound")}
                      </span>
                    </div>
                    <dl className="sec-dates">
                      <div>
                        <dt>{t("security.passkeys.added")}</dt>
                        <dd title={added.full}>{added.text}</dd>
                      </div>
                      <div>
                        <dt>{t("security.passkeys.lastUsedLabel")}</dt>
                        <dd title={used?.full}>
                          {used ? used.text : t("security.passkeys.neverUsed")}
                        </dd>
                      </div>
                    </dl>
                    <div className="sec-row-actions wide-only">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setRenaming(p)}
                        aria-label={t("security.passkeys.renameNamed", { name: p.name })}
                      >
                        {t("security.passkeys.rename")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={busy === p.id}
                        onClick={() => void removePasskey(p)}
                        aria-label={t("security.passkeys.removeNamed", { name: p.name })}
                      >
                        {t("action.remove")}
                      </Button>
                    </div>
                    <div className="sec-row-actions narrow-only">
                      <OverflowMenu
                        label={t("security.passkeys.actions", { name: p.name })}
                        items={[
                          {
                            label: t("security.passkeys.rename"),
                            icon: "edit",
                            onSelect: () => setRenaming(p),
                          },
                          {
                            label: t("action.remove"),
                            icon: "trash",
                            danger: true,
                            divider: true,
                            disabled: busy === p.id,
                            onSelect: () => void removePasskey(p),
                          },
                        ]}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="card sec-card" aria-labelledby="sec-backup">
          <div className="sec-card-head">
            <div className="grow">
              <h2 id="sec-backup">{t("security.backup.title")}</h2>
              <p>{t("security.backup.description")}</p>
            </div>
          </div>
          <ul className="sec-rows">
            <li className="sec-row">
              <span className="icon-tile">
                <Icon name="smartphone" size={16} />
              </span>
              <div className="sec-row-main">
                <span className="sec-row-title">
                  <span className="truncate">{t("security.totp.title")}</span>
                  {totp && <StatusDot tone="success">{t("security.totp.on")}</StatusDot>}
                </span>
                <span className="sec-row-sub" title={t("security.totp.description")}>
                  {t("security.totp.short")}
                </span>
              </div>
              <div className="sec-row-status">
                {!totp && <span className="small muted">{t("security.totp.off")}</span>}
              </div>
              <div className="sec-row-actions">
                {totp ? (
                  <Button
                    size="sm"
                    variant="danger"
                    loading={busy === "totp"}
                    onClick={() => void removeTotp()}
                  >
                    {t("security.totp.turnOff")}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={adding}
                    title={adding ? t("security.totp.waitPasskey") : undefined}
                    onClick={() => setTotpOpen(true)}
                  >
                    {t("security.totp.setUp")}
                  </Button>
                )}
              </div>
            </li>
            <li className="sec-row">
              <span className="icon-tile">
                <Icon name="lock" size={16} />
              </span>
              <div className="sec-row-main">
                <span className="sec-row-title">
                  <span className="truncate">{t("security.codes.title")}</span>
                </span>
                <span className="sec-row-sub" title={t("security.codes.description")}>
                  {t("security.codes.short")}
                </span>
              </div>
              {protectedAccount ? (
                <>
                  <div className="sec-row-status">
                    <CodesMeter left={recoveryCodesLeft} />
                  </div>
                  <div className="sec-row-actions">
                    <Button
                      size="sm"
                      icon="refresh"
                      loading={busy === "codes"}
                      onClick={() => void regenerate()}
                      aria-label={t("security.codes.regenerateNamed")}
                    >
                      {t("security.codes.regenerateShort")}
                    </Button>
                  </div>
                </>
              ) : (
                <p className="sec-row-status wide small muted">{t("security.codes.none")}</p>
              )}
            </li>
          </ul>
        </section>
      </div>
      {dialogs}
    </>
  );
}

/** Two factor settings. SSO accounts never see them: their identity provider decides. */
export function SecurityPage() {
  const me = useMe();
  if (me.authMethod !== "email") return <Navigate to="/app/settings" replace />;
  return <SecuritySettings />;
}
