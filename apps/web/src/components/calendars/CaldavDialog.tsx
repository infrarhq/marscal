import type { CalendarsOverview } from "@marscal/contracts";
import { type FormEvent, useRef, useState } from "react";
import { api } from "../../api";
import { useT } from "../../i18n";
import { Alert, Button, Dialog, ErrorNote, Field, Input, useAction } from "../ui";

type PresetId = "nextcloud" | "fastmail" | "icloud" | "infomaniak" | "other";

const PRESETS: { id: PresetId; url: string; fixed: boolean }[] = [
  { id: "nextcloud", url: "https://<your-host>/remote.php/dav", fixed: false },
  { id: "fastmail", url: "https://caldav.fastmail.com/", fixed: true },
  { id: "icloud", url: "https://caldav.icloud.com/", fixed: true },
  { id: "infomaniak", url: "https://sync.infomaniak.com", fixed: true },
  { id: "other", url: "", fixed: false },
];

const PLACEHOLDER_HOST = "<your-host>";

/** CalDAV accounts are stored as "username @ host"; split it back for a reconnect. */
function parseAccount(account: string): { username: string; host: string } {
  const at = account.lastIndexOf(" @ ");
  if (at < 0) return { username: account, host: "" };
  return { username: account.slice(0, at), host: account.slice(at + 3) };
}

function presetForHost(host: string): PresetId | undefined {
  if (!host) return undefined;
  return PRESETS.find((p) => p.fixed && p.url && new URL(p.url).host === host)?.id;
}

export function CaldavDialog({
  onClose,
  onConnected,
  reconnectAccount,
}: {
  onClose: () => void;
  onConnected: (o: CalendarsOverview) => void;
  /** The account of a failing CalDAV connection, to sign in again. */
  reconnectAccount?: string;
}) {
  const t = useT();
  const { busy, error, run, setError } = useAction();
  const initial = reconnectAccount ? parseAccount(reconnectAccount) : undefined;
  const initialPreset: PresetId = initial ? (presetForHost(initial.host) ?? "other") : "nextcloud";
  const [preset, setPreset] = useState<PresetId>(initialPreset);
  // A reconnect to an unknown server starts from its host, so only the path may need typing.
  const [serverUrl, setServerUrl] = useState(
    initialPreset === "other" && initial?.host
      ? `https://${initial.host}/`
      : (PRESETS.find((p) => p.id === initialPreset)?.url ?? ""),
  );
  const [editingUrl, setEditingUrl] = useState(false);
  const [username, setUsername] = useState(initial?.username ?? "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  // The URL is checked once the user leaves it; empty username and password only after Connect.
  const [urlTouched, setUrlTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const urlRef = useRef<HTMLInputElement>(null);
  const userRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const current = PRESETS.find((p) => p.id === preset);
  const urlLocked = Boolean(current?.fixed) && !editingUrl;

  function pick(id: PresetId) {
    setPreset(id);
    setEditingUrl(false);
    setServerUrl(PRESETS.find((p) => p.id === id)?.url ?? "");
    setError(undefined);
    setUrlTouched(false);
    setSubmitted(false);
    if (!PRESETS.find((p) => p.id === id)?.fixed) {
      // Let the field render as editable before focusing it.
      requestAnimationFrame(() => {
        const el = urlRef.current;
        if (!el) return;
        el.focus();
        const at = el.value.indexOf(PLACEHOLDER_HOST);
        if (at >= 0) el.setSelectionRange(at, at + PLACEHOLDER_HOST.length);
      });
    }
  }

  const url = serverUrl.trim();
  const hasPlaceholder = url.includes(PLACEHOLDER_HOST);
  const urlValid = !hasPlaceholder && /^https?:\/\/[^\s<>]+$/i.test(url);
  const urlError =
    (urlTouched || submitted) && !urlValid
      ? hasPlaceholder
        ? t("calendars.caldav.nextcloudHint")
        : t("calendars.caldav.invalidUrl")
      : undefined;
  const userError =
    submitted && username.trim() === "" ? t("calendars.caldav.usernameRequired") : undefined;
  const passwordError =
    submitted && password === "" ? t("calendars.caldav.passwordRequired") : undefined;

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    setSubmitted(true);
    if (!urlValid) {
      if (urlLocked) setEditingUrl(true);
      requestAnimationFrame(() => urlRef.current?.focus());
      return;
    }
    if (username.trim() === "") return userRef.current?.focus();
    if (password === "") return passwordRef.current?.focus();
    const overview = await run(() =>
      api.connectCaldav({ serverUrl: url, username: username.trim(), password }),
    );
    if (overview) onConnected(overview);
    else requestAnimationFrame(() => passwordRef.current?.select());
  }

  const hint =
    preset === "nextcloud"
      ? t("calendars.caldav.nextcloudHint")
      : preset === "other"
        ? t("calendars.caldav.otherHint")
        : undefined;

  return (
    <Dialog
      title={reconnectAccount ? t("calendars.caldav.reconnectTitle") : t("calendars.caldav.title")}
      description={
        reconnectAccount
          ? t("calendars.caldav.reconnectDescription", { account: reconnectAccount })
          : t("calendars.caldav.description")
      }
      icon="lock"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button type="submit" form="caldav-form" variant="primary" loading={busy}>
            {busy ? t("calendars.caldav.connecting") : t("calendars.caldav.connect")}
          </Button>
        </>
      }
    >
      <form id="caldav-form" className="cal-caldav" onSubmit={submit} noValidate>
        <fieldset className="cal-presets">
          <legend className="field-label">{t("calendars.caldav.provider")}</legend>
          <div className="cal-preset-grid">
            {PRESETS.map((p) => (
              <label key={p.id} className={`cal-preset${preset === p.id ? " active" : ""}`}>
                <input
                  type="radio"
                  name="caldav-preset"
                  value={p.id}
                  checked={preset === p.id}
                  onChange={() => pick(p.id)}
                />
                <span className="truncate">{t(`calendars.preset.${p.id}`)}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <ErrorNote error={error} />
        {preset === "icloud" && <Alert tone="info">{t("calendars.caldav.icloudNote")}</Alert>}

        <Field label={t("calendars.caldav.server")} hint={hint} error={urlError}>
          <Input
            ref={urlRef}
            type="url"
            value={serverUrl}
            readOnly={urlLocked}
            className={urlLocked ? "cal-url-locked" : undefined}
            onChange={(e) => setServerUrl(e.target.value)}
            onBlur={() => serverUrl !== "" && setUrlTouched(true)}
            placeholder="https://caldav.example.com/"
            autoComplete="url"
            spellCheck={false}
            suffix={
              urlLocked ? (
                <button
                  type="button"
                  className="link-btn"
                  aria-label={t("calendars.caldav.editServerLabel")}
                  onClick={() => {
                    setEditingUrl(true);
                    requestAnimationFrame(() => urlRef.current?.focus());
                  }}
                >
                  {t("calendars.caldav.editServer")}
                </button>
              ) : undefined
            }
          />
        </Field>
        <Field label={t("calendars.caldav.username")} error={userError}>
          <Input
            ref={userRef}
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            spellCheck={false}
            maxLength={200}
          />
        </Field>
        <Field
          label={t("calendars.caldav.password")}
          hint={t("calendars.caldav.passwordHint")}
          error={passwordError}
        >
          <Input
            ref={passwordRef}
            data-autofocus={initial?.username ? true : undefined}
            type={showPassword ? "text" : "password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            maxLength={500}
            suffix={
              <button
                type="button"
                className="link-btn"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={
                  showPassword
                    ? t("calendars.caldav.hidePassword")
                    : t("calendars.caldav.showPassword")
                }
                aria-pressed={showPassword}
              >
                {showPassword ? t("calendars.caldav.hide") : t("calendars.caldav.show")}
              </button>
            }
          />
        </Field>
      </form>
    </Dialog>
  );
}
