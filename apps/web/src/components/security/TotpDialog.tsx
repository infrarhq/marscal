import type { TotpSetup } from "@marscal/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "../../api";
import { useT } from "../../i18n";
import { Icon } from "../icons";
import { apiErrorText } from "../teams/util";
import { Button, CodeInput, CopyButton, Dialog, ErrorNote, Skeleton, useAction } from "../ui";
import { QrCode } from "./QrCode";

const TOTP_ERRORS = { invalid_code: "security.totp.error.invalidCode" };

/** Groups a base32 secret in blocks of four, easier to type by hand. */
function groupSecret(secret: string): string {
  return secret.match(/.{1,4}/g)?.join(" ") ?? secret;
}

/** A numbered step of the vertical stepper: active ink, done with a tick. */
function Step({
  n,
  state,
  title,
  children,
}: {
  n: number;
  state: "active" | "done" | "todo";
  title: string;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <li className={`totp-step ${state}`}>
      <span className="totp-disc" aria-hidden="true">
        {state === "done" ? <Icon name="check" size={14} /> : n}
      </span>
      <div className="totp-step-body">
        <span className="totp-step-title">
          {title}
          {state === "done" && (
            <span className="sr-only">{`, ${t("security.totp.stepDone")}`}</span>
          )}
        </span>
        {children}
      </div>
    </li>
  );
}

/**
 * Set up an authenticator app: scan the QR code (or type the key), then
 * confirm with a code. `onEnabled` receives recovery codes when this was the
 * first second factor.
 */
export function TotpDialog({
  onClose,
  onEnabled,
  onAlreadyEnabled,
}: {
  onClose: () => void;
  onEnabled: (recoveryCodes: string[] | null) => void;
  onAlreadyEnabled: () => void;
}) {
  const t = useT();
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [loadError, setLoadError] = useState<unknown>();
  const [code, setCode] = useState("");
  const [attempt, setAttempt] = useState(0);
  // Step 1 counts as done once the person starts typing a code.
  const [scanned, setScanned] = useState(false);
  const { busy, error, run, setError } = useAction();
  // On phones the dialog body scrolls: bring a wrong code message into view.
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: "nearest" });
  }, [error]);

  const load = useCallback(() => {
    setLoadError(undefined);
    api.totpSetup().then(setSetup, (err) => {
      if (err instanceof ApiError && err.code === "totp_already_enabled") onAlreadyEnabled();
      else setLoadError(err);
    });
  }, [onAlreadyEnabled]);

  // A new secret replaces the previous one on the server, so request it once
  // even when React runs effects twice in development.
  const requested = useRef(false);
  useEffect(() => {
    if (requested.current) return;
    requested.current = true;
    load();
  }, [load]);

  async function confirm(value: string) {
    if (!/^\d{6}$/.test(value) || busy) return;
    const res = await run(() => api.totpConfirm({ code: value }));
    if (res) onEnabled(res.recoveryCodes);
    else {
      setCode("");
      setAttempt((a) => a + 1);
    }
  }

  return (
    <Dialog
      size="lg"
      title={t("security.totp.setupTitle")}
      description={t("security.totp.setupDescription")}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button
            type="submit"
            form="totp-form"
            variant="primary"
            loading={busy}
            disabled={!setup || code.length !== 6}
          >
            {busy ? t("security.totp.turningOn") : t("security.totp.turnOn")}
          </Button>
        </>
      }
    >
      {loadError ? (
        <ErrorNote error={loadError} onRetry={load} />
      ) : (
        <form
          id="totp-form"
          className="totp-layout"
          onSubmit={(e) => {
            e.preventDefault();
            void confirm(code);
          }}
        >
          <div className="totp-scan">
            <div className="totp-qr">
              {setup ? (
                <QrCode value={setup.otpauthUrl} size={184} label={t("security.totp.qrLabel")} />
              ) : (
                <Skeleton height={184} width={184} radius={8} />
              )}
            </div>
            <details className="totp-manual">
              <summary>
                <Icon name="chevronRight" size={14} />
                {t("security.totp.manual")}
              </summary>
              {setup ? (
                <div className="totp-key">
                  <code className="totp-secret">{groupSecret(setup.secret)}</code>
                  <CopyButton text={setup.secret} label={t("security.totp.copyKey")} />
                </div>
              ) : (
                <Skeleton height={20} width="80%" />
              )}
            </details>
          </div>

          <ol className="totp-steps">
            <Step n={1} state={scanned ? "done" : "active"} title={t("security.totp.step1Title")}>
              <p className="small text-2">{t("security.totp.step1")}</p>
              <p className="small muted">{t("security.totp.description")}</p>
            </Step>
            <Step n={2} state={scanned ? "active" : "todo"} title={t("security.totp.step2Title")}>
              <p className="small text-2">{t("security.totp.step2")}</p>
              <div key={attempt} className={`totp-code${error ? " shake" : ""}`}>
                <CodeInput
                  value={code}
                  onChange={(v) => {
                    setCode(v);
                    if (v) setScanned(true);
                    if (error) setError(null);
                  }}
                  onComplete={(v) => void confirm(v)}
                  label={t("security.totp.codeLabel")}
                  invalid={Boolean(error)}
                  disabled={!setup || busy}
                  autoFocus={attempt > 0}
                />
              </div>
              {error ? (
                <p ref={errorRef} className="field-error" role="alert">
                  <Icon name="alertCircle" size={14} />
                  <span>{apiErrorText(t, error, TOTP_ERRORS)}</span>
                </p>
              ) : null}
            </Step>
          </ol>
        </form>
      )}
    </Dialog>
  );
}
