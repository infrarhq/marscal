import type { AdminUser, InstanceSettings, InstanceSettingsUpdate } from "@marscal/contracts";
import { type FormEvent, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api } from "../../api";
import { plural, useT } from "../../i18n";
import { useSession } from "../../session";
import { Icon } from "../icons";
import {
  Alert,
  Button,
  buttonClass,
  ErrorNote,
  Field,
  KeyValue,
  SaveCapsule,
  Skeleton,
  StatusDot,
  ToggleRow,
  useAction,
  useToast,
  Wordmark,
} from "../ui";
import { FormSection } from "./FormSection";
import { instanceLabel, type Loaded } from "./shared";

const FOOTER_MAX = 500;
const FORM_ID = "adm-settings";

export function SettingsTab({
  settings,
  users,
}: {
  settings: Loaded<InstanceSettings>;
  users: AdminUser[] | undefined;
}) {
  const t = useT();
  const toast = useToast();
  const { config } = useSession();
  const navigate = useNavigate();
  const { data, error, setData } = settings;
  const save = useAction();
  const [form, setForm] = useState<InstanceSettings | null>(null);

  useEffect(() => {
    if (data) setForm(data);
  }, [data]);

  if (error && !data)
    return (
      <ErrorNote
        title={t("admin.settings.loadError")}
        error={error}
        onRetry={() => void settings.reload()}
      />
    );
  if (!form || !data) return <SettingsSkeleton />;

  const dirty =
    form.bookingFooter !== data.bookingFooter ||
    form.requireTwoFactor !== data.requireTwoFactor ||
    form.allowConnectedApps !== data.allowConnectedApps;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    const body: InstanceSettingsUpdate = {
      bookingFooter: form.bookingFooter.trim(),
      requireTwoFactor: form.requireTwoFactor,
      allowConnectedApps: form.allowConnectedApps,
    };
    const saved = await save.run(() => api.updateSettings(body));
    if (saved) {
      setData(saved);
      toast(t("admin.settings.toast.saved"), "success");
    }
  }

  const fallbackName = instanceLabel(config?.instanceName);
  // The name is edited in Organisation › Company profile; shown here as saved.
  const orgName = data.organizationName.trim();
  const footerLeft = FOOTER_MAX - form.bookingFooter.length;
  const no2fa = users?.filter((u) => u.authMethod === "email" && !u.twoFactor && !u.disabled);

  return (
    <div className="adm-settings">
      <form
        id={FORM_ID}
        className="adm-settings-form"
        onSubmit={submit}
        aria-label={t("admin.settings.formLabel")}
      >
        {/* Above the sections, so the reason is in view when the capsule says Not saved. */}
        <ErrorNote error={save.error} />
        <FormSection
          title={t("admin.settings.title")}
          description={
            <>
              {t("admin.settings.description")}{" "}
              <Link to="/app/company">{t("admin.settings.nameInProfile")}</Link>
            </>
          }
        >
          <Field
            label={t("admin.settings.footer")}
            optional
            labelEnd={
              <span className={`figure-s${footerLeft < 20 ? " adm-near-limit" : ""}`}>
                {form.bookingFooter.length} / {FOOTER_MAX}
              </span>
            }
            hint={t("admin.settings.footerHint")}
          >
            <textarea
              value={form.bookingFooter}
              onChange={(e) => setForm({ ...form, bookingFooter: e.target.value })}
              maxLength={FOOTER_MAX}
              rows={3}
              placeholder={t("admin.settings.footerPlaceholder")}
            />
          </Field>
        </FormSection>

        <FormSection
          title={t("admin.settings.security")}
          description={t("admin.settings.securityDescription")}
        >
          <ToggleRow
            title={t("admin.settings.requireTwoFactor")}
            description={t("admin.settings.requireTwoFactorHint")}
            checked={form.requireTwoFactor}
            onChange={(v) => setForm({ ...form, requireTwoFactor: v })}
          />
          {form.requireTwoFactor && no2fa && no2fa.length > 0 && (
            <Alert
              tone="warning"
              action={
                // Leaving the tab would drop unsaved changes, so offer it once saved.
                !dirty && (
                  <Button size="sm" onClick={() => navigate("/app/members?filter=no2fa")}>
                    {t("admin.settings.viewPeople")}
                  </Button>
                )
              }
            >
              {plural(t, "admin.settings.no2fa", no2fa.length)}
            </Alert>
          )}
        </FormSection>

        <FormSection
          title={t("admin.settings.apps")}
          description={t("admin.settings.appsDescription")}
        >
          <ToggleRow
            title={t("admin.settings.allowConnectedApps")}
            description={t("admin.settings.allowConnectedAppsHint")}
            checked={form.allowConnectedApps}
            onChange={(v) => setForm({ ...form, allowConnectedApps: v })}
          />
        </FormSection>

        {config && (
          <FormSection
            title={t("admin.settings.provisioning")}
            description={t("admin.settings.provisioningDescription")}
          >
            <KeyValue
              items={[
                {
                  label: t("admin.settings.sso"),
                  value: config.providerName ? (
                    <StatusDot tone="success">
                      {t("admin.settings.ssoOn", { provider: config.providerName })}
                    </StatusDot>
                  ) : (
                    <StatusDot>{t("admin.settings.ssoOff")}</StatusDot>
                  ),
                },
                {
                  label: t("admin.settings.emailLogin"),
                  value: config.emailLogin ? (
                    <StatusDot tone="success">{t("admin.settings.emailOn")}</StatusDot>
                  ) : (
                    <StatusDot>{t("admin.settings.emailOff")}</StatusDot>
                  ),
                },
                {
                  label: t("admin.settings.twoFactorPolicy"),
                  value: data.requireTwoFactor
                    ? t("admin.settings.policyRequired")
                    : t("admin.settings.policyOptional"),
                },
              ]}
            />
            <div>
              <Link className={buttonClass({ size: "sm" })} to="/app/authentication">
                {t("admin.settings.manageSso")}
                <Icon name="chevronRight" size={14} />
              </Link>
            </div>
          </FormSection>
        )}
      </form>

      <aside className="adm-preview" aria-label={t("admin.settings.previewLabel")}>
        <div className="adm-preview-head">
          <h2>{t("admin.settings.previewTitle")}</h2>
          <p className="muted small">{t("admin.settings.previewLead")}</p>
        </div>
        <div className="adm-preview-frame" aria-hidden="true">
          <div className="adm-preview-card">
            <span className="adm-preview-avatar" />
            <span className="adm-preview-line" style={{ width: "46%" }} />
            <span className="adm-preview-line thin" style={{ width: "72%" }} />
            <span className="adm-preview-row" />
            <span className="adm-preview-row" />
          </div>
          <div className="adm-preview-footer">
            {form.bookingFooter.trim() && <p>{form.bookingFooter.trim()}</p>}
            <span className={orgName ? undefined : "muted"}>{orgName || fallbackName}</span>
            <span className="adm-preview-powered">
              {t("public.footer.poweredBy")}
              <Wordmark size={14} />
            </span>
          </div>
        </div>
      </aside>

      <SaveCapsule
        dirty={dirty}
        saving={save.busy}
        formId={FORM_ID}
        onDiscard={() => {
          setForm(data);
          save.setError(undefined);
        }}
        error={Boolean(save.error)}
        message={save.error ? t("state.saveFailed") : undefined}
      />
    </div>
  );
}

function SettingsSkeleton() {
  return (
    <div className="adm-settings" aria-busy="true">
      <div className="adm-settings-form">
        {[3, 1].map((fields, s) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
          <section key={s} className="adm-form-section">
            <div className="adm-form-section-head">
              <Skeleton width={120} height={16} />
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
      <div className="adm-preview">
        <Skeleton height={220} radius={12} />
      </div>
    </div>
  );
}
