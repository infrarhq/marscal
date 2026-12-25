import { publicPath } from "@marscal/contracts";
import { type ReactNode, useEffect, useState } from "react";
import { Link } from "react-router";
import { ApiError, api } from "../api";
import { useT } from "../i18n";
import { logoFile } from "../lib/pictures";
import { useMe, useSession } from "../session";
import { Icon } from "./icons";
import { PictureControl } from "./PictureControl";
import {
  Alert,
  Button,
  buttonClass,
  CopyButton,
  ErrorNote,
  errorMessage,
  Field,
  Input,
  Skeleton,
  StatusDot,
  useAction,
  useConfirm,
  useLoad,
  useToast,
} from "./ui";
import "./organisation.css";

/** Same rule as the contract: starts with a letter, single hyphens, 2 to 39 characters. */
const SLUG_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** What a save attempt did, so the page can chain the organisation and company saves. */
export type SaveOutcome = "saved" | "unchanged" | "cancelled" | "failed";

/**
 * A settings section of the Organisation pages: title and helper on the
 * left, controls on the right, a hairline between sections.
 */
export function OrgSection({
  title,
  hint,
  children,
}: {
  title: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="org-section">
      <div className="org-side">
        <h2>{title}</h2>
        {hint && <p>{hint}</p>}
      </div>
      <div className="org-main">{children}</div>
    </section>
  );
}

/** Field shaped placeholders while a section loads. */
export function OrgSectionSkeleton({ fields = 2 }: { fields?: number }) {
  return (
    <div className="org-skeleton" aria-busy="true">
      {Array.from({ length: fields }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
        <div key={i} className="org-skeleton-field">
          <Skeleton height={14} width={120} />
          <Skeleton height={36} radius={8} />
        </div>
      ))}
    </div>
  );
}

/**
 * The public profile of the organisation (name and booking address prefix)
 * and its sign in status. State lives here; the Company page renders the
 * sections and saves them with one capsule.
 */
export function useOrganisationProfile() {
  const t = useT();
  const { refresh } = useSession();
  const confirm = useConfirm();
  const load = useLoad(async () => {
    const [profile, authentication] = await Promise.all([api.organisation(), api.authentication()]);
    return { profile, authentication };
  });
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const save = useAction();
  useEffect(() => {
    if (load.data) {
      setName(load.data.profile.name);
      setSlug(load.data.profile.slug);
    }
  }, [load.data]);

  const profile = load.data?.profile;
  const dirty = Boolean(profile) && (name.trim() !== profile?.name || slug !== profile?.slug);
  const code = save.error instanceof ApiError ? save.error.code : null;
  const slugError =
    slug && !(SLUG_RE.test(slug) && slug.length >= 2)
      ? t("organisation.addressInvalid")
      : code === "organisation_slug_taken" || code === "organisation_address_in_use"
        ? t(`organisation.error.${code}`)
        : code === "organisation_slug_reserved"
          ? t("organisation.error.organisation_slug_reserved")
          : undefined;
  const nameError =
    slug && !name.trim()
      ? t("organisation.error.organisation_name_required")
      : code === "organisation_name_required"
        ? t("organisation.error.organisation_name_required")
        : undefined;
  const valid = !(slug && !(SLUG_RE.test(slug) && slug.length >= 2)) && !(slug && !name.trim());
  // Errors shown on a field are not repeated in the section banner.
  const bannerError =
    code === "organisation_slug_reserved" ||
    code === "organisation_slug_taken" ||
    code === "organisation_name_required"
      ? undefined
      : save.error;

  async function submit(): Promise<SaveOutcome> {
    const saved = load.data;
    if (!saved || !dirty) return "unchanged";
    if (!valid) return "failed";
    const host = window.location.host;
    const me = saved.profile;
    if (
      slug !== me.slug &&
      !(await confirm({
        title: t("organisation.changeAddress"),
        consequences: [
          { icon: "link", text: t("organisation.changeAddress.new", { url: `${host}/${slug}` }) },
          { icon: "alert", text: t("organisation.changeAddress.old") },
          { icon: "check", text: t("organisation.changeAddress.kept") },
        ],
        confirmLabel: t("organisation.changeAddress.confirm"),
      }))
    )
      return "cancelled";
    const updated = await save.run(async () => {
      const next = await api.updateOrganisation({
        name: name.trim(),
        slug,
        revision: me.revision,
      });
      await refresh();
      return next;
    });
    if (!updated) return "failed";
    load.setData({ ...saved, profile: updated });
    return "saved";
  }

  function discard() {
    if (load.data) {
      setName(load.data.profile.name);
      setSlug(load.data.profile.slug);
    }
    save.setError(undefined);
  }

  function reload() {
    save.setError(undefined);
    void load.reload();
  }

  return {
    load,
    name,
    setName: (value: string) => {
      setName(value);
      if (code === "organisation_name_required") save.setError(undefined);
    },
    slug,
    setSlug: (value: string) => {
      setSlug(value);
      if (code === "organisation_slug_reserved" || code === "organisation_slug_taken")
        save.setError(undefined);
    },
    dirty,
    valid,
    busy: save.busy,
    error: save.error,
    bannerError,
    slugError,
    nameError,
    submit,
    discard,
    reload,
  };
}

/** The company logo. It is saved on its own, so the fields around it keep what was typed. */
function LogoField({ saved, disabled }: { saved: string | null; disabled?: boolean }) {
  const t = useT();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [logo, setLogo] = useState(saved);

  async function change(file: File | null) {
    const profile = await run(async () =>
      file ? api.setLogo(await logoFile(file)) : api.removeLogo(),
    );
    if (!profile) return;
    setLogo(profile.logo);
    toast(t(file ? "organisation.logo.saved" : "organisation.logo.removed"), "success");
  }

  return (
    <PictureControl
      preview={
        <span className={`logo-preview ${logo ? "filled" : "empty"}`}>
          {logo ? <img src={logo} alt={t("organisation.logo")} /> : <Icon name="plus" />}
        </span>
      }
      title={t("organisation.logo")}
      hint={t("organisation.logo.hint")}
      present={Boolean(logo)}
      uploadLabel={t("organisation.logo.upload")}
      busy={busy}
      disabled={disabled}
      error={error}
      onFile={(file) => void change(file)}
      onRemove={() => void change(null)}
    />
  );
}

export type OrganisationProfileState = ReturnType<typeof useOrganisationProfile>;

/** The organisation's public profile and sign in sections, for the Company page. */
export function OrganisationProfileSections({
  org,
  disabled,
}: {
  org: OrganisationProfileState;
  disabled?: boolean;
}) {
  const t = useT();
  const me = useMe();
  const { data, error } = org.load;
  const host = window.location.host;

  if (error && !data)
    return (
      <OrgSection title={t("organisation.publicProfile")} hint={t("organisation.optional")}>
        <ErrorNote title={t("organisation.loadError")} error={error} onRetry={org.reload} />
      </OrgSection>
    );
  if (!data)
    return (
      <>
        <OrgSection title={t("organisation.publicProfile")} hint={t("organisation.optional")}>
          <OrgSectionSkeleton fields={2} />
        </OrgSection>
        <OrgSection title={t("organisation.authentication")} hint={t("organisation.signInHint")}>
          <Skeleton height={56} radius={12} />
        </OrgSection>
      </>
    );

  const active = data.authentication.active;
  const conflict = org.error instanceof ApiError && org.error.code === "organisation_changed";
  const preview = `${host}${publicPath(org.slug, `/${me.username}`)}`;
  const savedUrl = `${window.location.origin}${publicPath(data.profile.slug, `/${me.username}`)}`;
  const slugChanged = org.slug !== data.profile.slug;

  return (
    <>
      <OrgSection title={t("organisation.publicProfile")} hint={t("organisation.optional")}>
        {org.bannerError ? (
          <Alert
            tone="danger"
            title={conflict ? t("organisation.conflictTitle") : undefined}
            action={
              <Button size="sm" icon="refresh" onClick={org.reload}>
                {t("company.reload")}
              </Button>
            }
          >
            {conflict
              ? t("organisation.error.organisation_changed")
              : errorMessage(org.bannerError)}
          </Alert>
        ) : null}
        <LogoField saved={data.profile.logo} disabled={disabled} />
        <div className="grid-2 org-grid">
          <Field label={t("organisation.name")} error={org.nameError}>
            <Input
              value={org.name}
              maxLength={120}
              autoComplete="organization"
              invalid={Boolean(org.nameError)}
              onChange={(e) => org.setName(e.target.value)}
              disabled={disabled}
            />
          </Field>
          <Field
            label={t("organisation.address")}
            hint={org.slugError ? undefined : t("organisation.addressHint")}
            error={org.slugError}
          >
            <Input
              prefix={`${host}/`}
              value={org.slug}
              maxLength={39}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              placeholder="infrar"
              invalid={Boolean(org.slugError)}
              onChange={(e) => org.setSlug(e.target.value.toLowerCase().trim())}
              disabled={disabled}
            />
          </Field>
        </div>
        <div className="org-link" aria-live="polite">
          <Icon name="globe" size={16} />
          <span className="org-link-text">
            <span className="org-link-label">{t("organisation.linkPreview")}</span>
            <span className={`mono truncate${org.slugError ? " invalid" : ""}`} title={preview}>
              {preview}
            </span>
          </span>
          {slugChanged ? (
            <StatusDot>{t("organisation.linkUnsaved")}</StatusDot>
          ) : (
            <CopyButton text={savedUrl} iconOnly variant="ghost" label={t("action.copyLink")} />
          )}
        </div>
      </OrgSection>

      <OrgSection title={t("organisation.authentication")} hint={t("organisation.signInHint")}>
        <div className="org-status-row">
          <span className="icon-tile">
            <Icon name="fingerprint" size={16} />
          </span>
          <span className="org-status-body">
            <span className="strong truncate">
              {active ? active.providerName : t("organisation.ssoTitle")}
            </span>
            {!active && <span className="small muted">{t("organisation.ssoOptional")}</span>}
          </span>
          <span className="org-status-trail">
            <StatusDot tone={active ? "success" : "neutral"}>
              {t(active ? "organisation.connected" : "organisation.notConnected")}
            </StatusDot>
            <Link className={buttonClass({ size: "sm" })} to="/app/authentication">
              {t(active ? "organisation.manage" : "organisation.configure")}
            </Link>
          </span>
        </div>
      </OrgSection>
    </>
  );
}
