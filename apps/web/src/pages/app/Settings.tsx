import type { UpdateMe } from "@marscal/contracts";
import { publicPath } from "@marscal/contracts";
import { DateTime } from "luxon";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { ApiError, api } from "../../api";
import { SsoAccountCard } from "../../components/admin/AuthenticationTab";
import { locationIcon, locationLabel } from "../../components/bookings/format";
import { Icon } from "../../components/icons";
import { apiErrorText } from "../../components/teams/util";
import {
  Avatar,
  Badge,
  buttonClass,
  CopyButton,
  ErrorNote,
  Field,
  Input,
  SaveCapsule,
  Segmented,
  Skeleton,
  TimeZoneSelect,
  useAction,
  useLoad,
  useToast,
  Wordmark,
} from "../../components/ui";
import { plural, useT } from "../../i18n";
import { formatDuration, timeFormat } from "../../lib/time";
import { useMe, useSession } from "../../session";
import "../../components/security/settings.css";

const USERNAME_RE = /^[a-z0-9][a-z0-9-]{1,38}$/;
const USERNAME_ERRORS: Record<string, string> = {
  username_taken: "settings.error.usernameTaken",
  username_reserved: "settings.error.usernameReserved",
};
const TIMEZONE_ERRORS: Record<string, string> = { invalid_timezone: "settings.error.timezone" };
/** Event types shown in the preview before "n more". */
const PREVIEW_EVENTS = 3;

interface Draft {
  name: string;
  username: string;
  bio: string;
  timezone: string;
  timeFormat: 12 | 24;
}

const SLOT = "\u0000";

/** Renders a translated sentence with its figure (a time) in the display face. */
function withFigure(text: string, figure: string): ReactNode {
  const [before, after = ""] = text.split(SLOT);
  return (
    <>
      {before}
      <span className="figure">{figure}</span>
      {after}
    </>
  );
}

function errorCode(err: unknown): string | null {
  return err instanceof ApiError ? err.code : null;
}

/** A settings section: title and helper on the left, controls on the right. */
function ProfileSection({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section className="pf-section" aria-label={title}>
      <div className="pf-side">
        <h2>{title}</h2>
        <p>{hint}</p>
      </div>
      <div className="pf-main">{children}</div>
    </section>
  );
}

/** A miniature of the public booking page, updated from the unsaved draft. */
function PublicPreview({
  draft,
  host,
  usernameValid,
  dirty,
}: {
  draft: Draft;
  host: string;
  usernameValid: boolean;
  dirty: boolean;
}) {
  const t = useT();
  const me = useMe();
  const events = useLoad(() => api.eventTypes(), []);
  const visible = useMemo(
    () =>
      (events.data ?? [])
        .filter((e) => !e.hidden && !e.teamId && e.userId === me.id)
        .sort((a, b) => a.position - b.position),
    [events.data, me.id],
  );
  const savedPath = publicPath(me.organisationSlug, `/${me.username}`);
  const savedUrl = `${window.location.origin}${savedPath}`;
  const name = draft.name.trim() || t("settings.preview.noName");

  return (
    <aside className="pf-preview" aria-label={t("settings.preview.title")}>
      <div className="pf-preview-head">
        <div>
          <h2>{t("settings.preview.title")}</h2>
          <p>{t("settings.preview.hint")}</p>
        </div>
        <div className="row-nowrap">
          <CopyButton text={savedUrl} iconOnly variant="ghost" label={t("settings.preview.copy")} />
          <a
            href={savedPath}
            target="_blank"
            rel="noreferrer"
            className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true })}
            title={t("settings.preview.open")}
            aria-label={t("settings.preview.open")}
          >
            <Icon name="external" size={14} />
          </a>
        </div>
      </div>

      <div className="pf-browser">
        <div className="pf-url">
          <Icon name="globe" size={14} />
          <span className={`mono truncate${usernameValid ? "" : " invalid"}`}>
            {host}/{draft.username}
          </span>
          {!usernameValid ? (
            <span className="pf-url-state danger">{t("settings.preview.invalid")}</span>
          ) : (
            dirty && (
              <span className="pf-url-state">
                <span className="status-dot" aria-hidden="true" />
                {t("settings.preview.unsaved")}
              </span>
            )
          )}
        </div>
        <div className="pf-page">
          <div className="pf-card">
            <Avatar name={draft.name.trim() || me.name} size="lg" />
            <h3 className={draft.name.trim() ? undefined : "placeholder"}>{name}</h3>
            {draft.bio.trim() ? (
              <p className="pf-bio">{draft.bio}</p>
            ) : (
              <p className="pf-bio placeholder">{t("settings.preview.noBio")}</p>
            )}
            <div className="pf-events">
              {events.error && !events.data ? (
                <p className="small muted">{t("settings.preview.eventsError")}</p>
              ) : !events.data ? (
                <>
                  <Skeleton height={56} radius={8} />
                  <Skeleton height={56} radius={8} />
                </>
              ) : visible.length === 0 ? (
                <p className="small muted">{t("settings.preview.noEvents")}</p>
              ) : (
                <>
                  {visible.slice(0, PREVIEW_EVENTS).map((e) => (
                    <div key={e.id} className="pf-event">
                      <div className="grow">
                        <span className="pf-event-title truncate">{e.title}</span>
                        <span className="pf-event-meta">
                          <span className="figure-s">{formatDuration(t, e.durationMinutes)}</span>
                          <span aria-hidden="true">·</span>
                          <Icon name={locationIcon(e.location.kind)} size={13} />
                          <span className="truncate">{locationLabel(t, e.location.kind)}</span>
                        </span>
                      </div>
                      <Icon name="chevronRight" size={14} />
                    </div>
                  ))}
                  {visible.length > PREVIEW_EVENTS && (
                    <p className="xsmall muted pf-more">
                      {plural(t, "settings.preview.more", visible.length - PREVIEW_EVENTS, {
                        count: visible.length - PREVIEW_EVENTS,
                      })}
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
          <div className="pf-powered">
            <span>{t("public.poweredBy")}</span>
            <Wordmark size={14} />
          </div>
        </div>
      </div>

      {(me.isAdmin || me.teams.length > 0) && (
        <div className="pf-access">
          <h3 className="overline">{t("settings.access.title")}</h3>
          <ul>
            {me.isAdmin && (
              <li>
                <span className="icon-tile">
                  <Icon name="shield" size={16} />
                </span>
                <span className="grow">
                  <span className="strong">{t("settings.instanceAdmin")}</span>
                  <span className="xsmall muted">{t("settings.instanceAdminHint")}</span>
                </span>
              </li>
            )}
            {me.teams.map((team) => (
              <li key={team.id}>
                <Avatar name={team.name} size="md" />
                <Link to={`/app/teams/${team.id}`} className="grow truncate pf-team">
                  {team.name}
                </Link>
                <Badge>{t(`role.${team.role}`)}</Badge>
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
}

export function SettingsPage() {
  const t = useT();
  const me = useMe();
  const toast = useToast();
  const { refresh } = useSession();
  const { busy, error, run, setError } = useAction();

  const initial = useMemo<Draft>(
    () => ({
      name: me.name,
      username: me.username,
      bio: me.bio,
      timezone: me.timezone,
      timeFormat: me.timeFormat,
    }),
    [me],
  );
  const [draft, setDraft] = useState<Draft>(initial);
  useEffect(() => setDraft(initial), [initial]);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  // A clock for the time format sample, so "Now it is" stays true.
  const [now, setNow] = useState(() => DateTime.now());
  useEffect(() => {
    const id = setInterval(() => setNow(DateTime.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const dirty = (Object.keys(initial) as (keyof Draft)[]).some((k) => initial[k] !== draft[k]);
  const usernameValid = USERNAME_RE.test(draft.username);
  const nameValid = draft.name.trim().length > 0;
  const valid = usernameValid && nameValid;
  const usernameChanged = draft.username !== me.username;

  // Public profiles live at host/username, or host/organisation/username with a namespace.
  const host = `${window.location.host}${publicPath(me.organisationSlug, "")}`;
  const sample = now.setZone(draft.timezone).toFormat(timeFormat(draft.timeFormat === 12));

  const code = errorCode(error);
  const usernameServerError = code && code in USERNAME_ERRORS;
  const timezoneServerError = code && code in TIMEZONE_ERRORS;
  const otherError = error && !usernameServerError && !timezoneServerError ? error : null;

  const formRef = useRef<HTMLFormElement>(null);
  const save = async () => {
    if (!dirty || busy) return;
    if (!valid) {
      // Save is still offered while the form is invalid: take the person to the first problem.
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    const body: UpdateMe = {
      name: draft.name.trim(),
      username: draft.username,
      bio: draft.bio,
      timezone: draft.timezone,
      timeFormat: draft.timeFormat,
    };
    const updated = await run(() => api.updateMe(body));
    if (updated) {
      await refresh();
      toast(t("settings.saved"), "success");
    }
  };

  const discard = () => {
    setDraft(initial);
    setError(null);
  };

  const usernameError = usernameServerError
    ? apiErrorText(t, error, USERNAME_ERRORS)
    : !usernameValid
      ? t("settings.field.usernameInvalid")
      : undefined;

  return (
    <div className="pf-layout">
      <div className="pf-form">
        <form
          id="profile-form"
          ref={formRef}
          className="pf-fields"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {otherError ? <ErrorNote error={otherError} /> : null}

          <ProfileSection
            title={t("settings.section.public")}
            hint={t("settings.section.publicHint")}
          >
            <div className="pf-photo">
              <Avatar name={draft.name.trim() || me.name} size="xl" />
              <div>
                <span className="strong">{t("settings.photo.title")}</span>
                <span className="small muted">{t("settings.photo.hint")}</span>
              </div>
            </div>
            <div className="pf-identity">
              <Field
                label={t("settings.field.name")}
                hint={t("settings.field.nameHint")}
                error={nameValid ? undefined : t("settings.field.nameRequired")}
              >
                <Input
                  value={draft.name}
                  maxLength={120}
                  autoComplete="name"
                  onChange={(e) => set({ name: e.target.value })}
                />
              </Field>
              <Field
                label={t("settings.field.username")}
                error={usernameError}
                hint={
                  usernameChanged ? (
                    <span className="pf-warn">
                      <Icon name="alert" size={14} />
                      <span title={t("settings.field.usernameChange")}>
                        {t("settings.field.usernameChangeShort", {
                          url: `${host}/${me.username}`,
                        })}
                      </span>
                    </span>
                  ) : undefined
                }
              >
                <Input
                  prefix={`${host}/`}
                  value={draft.username}
                  maxLength={39}
                  autoComplete="username"
                  spellCheck={false}
                  invalid={Boolean(usernameError)}
                  suffix={
                    usernameValid && !usernameServerError ? (
                      <span className="pf-ok" title={t("settings.field.usernameValid")}>
                        <Icon name="check" size={14} />
                      </span>
                    ) : undefined
                  }
                  onChange={(e) => {
                    set({ username: e.target.value.toLowerCase().trim() });
                    if (usernameServerError) setError(null);
                  }}
                />
              </Field>
            </div>
            {usernameChanged && usernameValid && (
              <p className="sr-only" aria-live="polite">
                {t("settings.field.usernameChange")}
              </p>
            )}
            <Field
              label={t("settings.field.bio")}
              optional
              labelEnd={<span className="figure-s">{`${draft.bio.length} / 1000`}</span>}
              hint={t("settings.field.bioHint")}
            >
              <textarea
                value={draft.bio}
                maxLength={1000}
                rows={4}
                placeholder={t("settings.field.bioPlaceholder")}
                onChange={(e) => set({ bio: e.target.value })}
              />
            </Field>
          </ProfileSection>

          <ProfileSection
            title={t("settings.section.preferences")}
            hint={t("settings.section.preferencesHint")}
          >
            <Field
              label={t("time.timezone")}
              hint={t("settings.field.timezoneHint")}
              error={timezoneServerError ? apiErrorText(t, error, TIMEZONE_ERRORS) : undefined}
            >
              <TimeZoneSelect
                value={draft.timezone}
                showNow
                hour12={draft.timeFormat === 12}
                onChange={(timezone) => {
                  set({ timezone });
                  if (timezoneServerError) setError(null);
                }}
              />
            </Field>
            <div className="grid-2 pf-grid">
              <div className="field pf-time-format">
                <span className="field-label">{t("settings.field.timeFormat")}</span>
                <Segmented<"12" | "24">
                  value={draft.timeFormat === 12 ? "12" : "24"}
                  onChange={(v) => set({ timeFormat: v === "12" ? 12 : 24 })}
                  label={t("settings.field.timeFormat")}
                  options={[
                    { value: "24", label: t("settings.timeFormat.24") },
                    { value: "12", label: t("settings.timeFormat.12") },
                  ]}
                />
                <span className="hint" aria-live="polite">
                  {withFigure(t("settings.timeFormat.example", { time: SLOT }), sample)}
                </span>
              </div>
            </div>
          </ProfileSection>
        </form>

        {/* Outside the profile form: the SSO card has its own forms (email recovery code). */}
        <ProfileSection
          title={t("settings.section.signIn")}
          hint={t("settings.section.signInHint")}
        >
          <div className="pf-signin">
            <span className="pf-email">
              <Icon name="lock" size={16} />
              <span className="truncate">{me.email}</span>
            </span>
            <p className="small muted">
              {me.authMethod === "email"
                ? t("settings.field.emailHintCode")
                : t("settings.field.emailHint")}{" "}
              {t("settings.field.emailLocked")}
            </p>
            {me.authMethod === "email" && (
              <Link to="/app/security" className="pf-link small">
                {t("settings.securityLink")}
                <Icon name="arrowRight" size={14} />
              </Link>
            )}
          </div>
          <SsoAccountCard />
          {me.ssoLinked && (
            <div className="pf-groups">
              <span className="field-label">{t("settings.groups.title")}</span>
              {me.idpGroups.length === 0 ? (
                <p className="small muted">{t("settings.groups.empty")}</p>
              ) : (
                <ul className="pf-chips">
                  {me.idpGroups.map((g) => (
                    <li key={g} className="mono">
                      {g}
                    </li>
                  ))}
                </ul>
              )}
              <p className="hint">{t("settings.groups.description")}</p>
            </div>
          )}
        </ProfileSection>
      </div>

      <PublicPreview draft={draft} host={host} usernameValid={usernameValid} dirty={dirty} />

      <SaveCapsule
        dirty={dirty}
        saving={busy}
        onSave={() => void save()}
        onDiscard={discard}
        error={!valid || Boolean(error)}
        message={
          !valid
            ? t("settings.capsule.invalid")
            : error && !busy
              ? t("settings.capsule.failed")
              : undefined
        }
      />
    </div>
  );
}
