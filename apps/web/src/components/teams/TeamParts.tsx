import type { Team, TeamMember, TeamRole } from "@marscal/contracts";
import { publicPath, slugify } from "@marscal/contracts";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { ApiError, api } from "../../api";
import { useT } from "../../i18n";
import { useMe } from "../../session";
import { Icon } from "../icons";
import { Alert, Badge, Button, CopyButton, Dialog, Field, Input, Popover, useAction } from "../ui";
import { apiErrorText, SLUG_RE } from "./util";

export const TEAM_ROLES: TeamRole[] = ["owner", "admin", "member"];

export const TEAM_ERRORS = { slug_taken: "teams.error.slugTaken" };

/** A role as a quiet label: Owner filled, Admin and Member outlined. */
export function RoleBadge({ role }: { role: TeamRole }) {
  const t = useT();
  return <Badge outline={role !== "owner"}>{t(`role.${role}`)}</Badge>;
}

/** Where a membership comes from: plain text for manual, a shield chip when synced. */
export function SourceLabel({ source }: { source: TeamMember["source"] }) {
  const t = useT();
  if (source === "manual") return <span className="muted">{t("teams.source.manualLong")}</span>;
  return (
    <span className="team-source" title={t("teams.members.idpTooltip")}>
      <Icon name="shield" size={12} />
      {t(`teams.source.${source}`)}
    </span>
  );
}

/** Host part of a public URL, without the protocol. */
export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

/** The team's public page; under the organisation's namespace when it has one. */
export function teamPublicUrl(organisationSlug: string, slug: string): string {
  return `${window.location.origin}${publicPath(organisationSlug, `/team/${slug}`)}`;
}

/** The team page address as a pill with a copy button inside. */
export function LinkPill({ url, label }: { url: string; label?: string }) {
  const t = useT();
  return (
    <span className="link-pill">
      <Icon name="globe" size={14} />
      <a href={url} target="_blank" rel="noreferrer" className="mono truncate" title={url}>
        {displayUrl(url)}
      </a>
      <CopyButton text={url} iconOnly variant="ghost" label={label ?? t("action.copyLink")} />
    </span>
  );
}

/** Arrow keys between the enabled options of a custom listbox or menu. */
export function onListKeys(e: KeyboardEvent<HTMLElement>, selector: string) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>(selector)];
  if (items.length === 0) return;
  e.preventDefault();
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next =
    e.key === "Home"
      ? 0
      : e.key === "End"
        ? items.length - 1
        : e.key === "ArrowDown"
          ? (i + 1) % items.length
          : (i - 1 + items.length) % items.length;
  items[next]?.focus();
}

/**
 * Role picker: a button with the current role that opens a menu where each
 * role carries a one line description. Owner is disabled, with the reason,
 * when the viewer cannot appoint owners.
 */
export function RolePicker({
  value,
  onChange,
  canAppointOwner,
  label,
  busy,
  disabled,
  disabledReason,
  prefix,
  size = "sm",
  align = "end",
}: {
  value: TeamRole;
  onChange: (role: TeamRole) => void;
  canAppointOwner: boolean;
  /** Accessible name, e.g. "Role of Marco Bianchi". */
  label: string;
  busy?: boolean;
  disabled?: boolean;
  /** Shown as the tooltip of a disabled picker, next to a lock. */
  disabledReason?: string;
  /** Text before the role inside the button, e.g. "as". */
  prefix?: string;
  size?: "sm" | "md";
  align?: "start" | "end";
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const descBase = useId();
  // Like the kit OverflowMenu: focus returns to the trigger after Escape or a pick.
  const close = (reason?: "escape" | "outside") => {
    setOpen(false);
    if (reason !== "outside") trigger.current?.focus();
  };
  if (disabled) {
    return (
      <span
        className={`role-picker locked${size === "md" ? " md" : ""}`}
        title={disabledReason}
        role="img"
        aria-label={`${label}: ${t(`role.${value}`)}. ${disabledReason ?? ""}`}
      >
        <span>{t(`role.${value}`)}</span>
        <Icon name="lock" size={13} />
      </span>
    );
  }
  return (
    <div className="mc-pop-wrap">
      <button
        ref={trigger}
        type="button"
        className={`role-picker${size === "md" ? " md" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label}: ${t(`role.${value}`)}`}
        aria-busy={busy || undefined}
        disabled={busy}
        onClick={() => setOpen((o) => !o)}
      >
        <span>
          {prefix && <span className="muted">{prefix} </span>}
          {t(`role.${value}`)}
        </span>
        {busy ? (
          <span className="spinner" aria-hidden="true" />
        ) : (
          <Icon name="chevronDown" size={14} />
        )}
      </button>
      <Popover open={open} onClose={close} align={align} label={label}>
        {/* Kit menu styling; local only because MenuItem has no checked (menuitemradio) state. */}
        <div
          className="mc-menu role-menu"
          role="menu"
          onKeyDown={(e) => onListKeys(e, '[role="menuitemradio"]:not(:disabled)')}
        >
          {TEAM_ROLES.map((r) => {
            // Keeping someone an owner is always allowed; appointing a new one is not.
            const locked = r === "owner" && !canAppointOwner && r !== value;
            const desc = locked ? t("teams.role.ownerLocked") : t(`teams.role.${r}.desc`);
            return (
              <button
                key={r}
                type="button"
                role="menuitemradio"
                className="two-line"
                aria-checked={r === value}
                aria-disabled={locked || undefined}
                aria-describedby={`${descBase}-${r}`}
                title={locked ? desc : undefined}
                // biome-ignore lint/a11y/noAutofocus: the menu moves focus to the current role
                autoFocus={r === value}
                onClick={() => {
                  if (locked) return;
                  close();
                  if (r !== value) onChange(r);
                }}
              >
                <span className="menu-text">
                  <span className="menu-label">{t(`role.${r}`)}</span>
                  <span className="menu-desc" id={`${descBase}-${r}`}>
                    {desc}
                  </span>
                </span>
                {r === value && <Icon name="check" size={14} className="role-check" />}
              </button>
            );
          })}
        </div>
      </Popover>
    </div>
  );
}

/** Instance admins create teams; the creator becomes the first owner. */
export function CreateTeamDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (team: Team) => void;
}) {
  const t = useT();
  const me = useMe();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [description, setDescription] = useState("");
  const [touched, setTouched] = useState(false);
  const { busy, error, run, setError } = useAction();

  const slugValid = SLUG_RE.test(slug);
  const valid = name.trim().length > 0 && slugValid;
  const slugTaken = error instanceof ApiError && error.code === "slug_taken";
  const slugError = slugTaken
    ? t("teams.error.slugTaken")
    : (touched || slugEdited) && slug !== "" && !slugValid
      ? t("teams.field.slugInvalid")
      : touched && slug === "" && name.trim() !== ""
        ? t("teams.field.slugInvalid")
        : undefined;

  const submit = async () => {
    setTouched(true);
    if (!valid) return;
    const team = await run(() =>
      api.createTeam({ name: name.trim(), slug, description: description.trim() }),
    );
    if (team) onCreated(team);
  };

  return (
    <Dialog
      title={t("teams.create.title")}
      description={t("teams.create.description")}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button type="submit" form="create-team" variant="primary" loading={busy}>
            {busy ? t("teams.create.busy") : t("teams.create.submit")}
          </Button>
        </>
      }
    >
      <form
        id="create-team"
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {error && !slugTaken ? (
          <Alert tone="danger">{apiErrorText(t, error, TEAM_ERRORS)}</Alert>
        ) : null}
        <Field
          label={t("teams.field.name")}
          error={touched && !name.trim() ? t("teams.field.nameRequired") : undefined}
        >
          <Input
            value={name}
            maxLength={120}
            autoFocus
            data-autofocus
            placeholder={t("teams.field.namePlaceholder")}
            onChange={(e) => {
              setName(e.target.value);
              if (!slugEdited) setSlug(slugify(e.target.value));
            }}
          />
        </Field>
        <div className="stack-sm">
          <Field label={t("teams.field.slug")} hint={t("teams.field.slugHint")} error={slugError}>
            <Input
              prefix={publicPath(me.organisationSlug, "/team/")}
              value={slug}
              maxLength={63}
              invalid={Boolean(slugError)}
              spellCheck={false}
              autoCapitalize="off"
              onChange={(e) => {
                setSlugEdited(true);
                if (slugTaken) setError(undefined);
                setSlug(e.target.value.toLowerCase());
              }}
            />
          </Field>
          <UrlPreview slug={slug} valid={slugValid && !slugTaken} />
        </div>
        <Field
          label={t("teams.field.description")}
          optional
          hint={t("teams.field.descriptionHint")}
          labelEnd={<span className="figure-s">{`${description.length} / 2000`}</span>}
        >
          <textarea
            value={description}
            maxLength={2000}
            rows={3}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
      </form>
    </Dialog>
  );
}

/** "Guests book this team at host/team/slug", with a check when the address is valid. */
export function UrlPreview({ slug, valid }: { slug: string; valid: boolean }) {
  const t = useT();
  const me = useMe();
  const url = teamPublicUrl(me.organisationSlug, slug || "…");
  return (
    <p className="url-live" aria-live="polite">
      <Icon name="globe" size={14} />
      <span className="url-flow">
        <span className="muted">{t("teams.field.preview")}</span>{" "}
        <span className="url-text">{displayUrl(url)}</span>
        {valid && (
          <span className="ok">
            <Icon name="check" size={14} />
          </span>
        )}
      </span>
    </p>
  );
}
