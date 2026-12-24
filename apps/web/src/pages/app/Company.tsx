import { COUNTRY_CODES, type CompanyProfile, type CompanyProfileUpdate } from "@marscal/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate } from "react-router";
import { ApiError, api } from "../../api";
import {
  OrganisationProfileSections,
  OrgSection,
  OrgSectionSkeleton,
  type SaveOutcome,
  useOrganisationProfile,
} from "../../components/OrganisationProfile";
import {
  Alert,
  Button,
  buttonClass,
  Card,
  Empty,
  ErrorNote,
  errorMessage,
  Field,
  Input,
  KeyValue,
  SaveCapsule,
  Skeleton,
  useAction,
  useLoad,
  useToast,
} from "../../components/ui";
import { useT } from "../../i18n";
import { useMe } from "../../session";
import "../../components/organisation.css";

type TextKey = Exclude<keyof CompanyProfileUpdate, "revision" | "countryCode">;

/** Loose check for an optional email field; the server validates again. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Organisation › Company profile: the public profile (name, booking address
 * prefix), the sign in status and the invoicing details, saved together
 * with one capsule.
 */
export function CompanyPage() {
  const me = useMe();
  return me.isAdmin ? <CompanyProfilePage /> : <Navigate to="/app/settings" replace />;
}

function CompanyProfilePage() {
  const t = useT();
  const toast = useToast();
  const org = useOrganisationProfile();
  const company = useCompanyProfile();
  const formRef = useRef<HTMLFormElement>(null);
  const [failed, setFailed] = useState(false);

  const dirty = org.dirty || company.dirty;
  const busy = org.busy || company.busy;
  const valid = org.valid && company.valid;

  async function save() {
    if (!dirty || busy) return;
    if (!valid) {
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    setFailed(false);
    // The organisation first: it may ask to confirm a new booking address.
    const first: SaveOutcome = await org.submit();
    if (first === "cancelled") return;
    if (first === "failed") {
      setFailed(true);
      return;
    }
    const second: SaveOutcome = company.dirty ? await company.submit() : "unchanged";
    if (second === "failed") {
      setFailed(true);
      if (first === "saved") toast(t("organisation.saved"), "success");
      return;
    }
    toast(
      first === "saved" && second === "saved"
        ? t("organisation.savedAll")
        : first === "saved"
          ? t("organisation.saved")
          : t("company.saved"),
      "success",
    );
  }

  function discard() {
    org.discard();
    company.discard();
    setFailed(false);
  }

  return (
    <form
      ref={formRef}
      className="org-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <OrganisationProfileSections org={org} disabled={busy} />
      <CompanySections company={company} disabled={busy} />
      <SaveCapsule
        dirty={dirty}
        saving={busy}
        onSave={() => void save()}
        onDiscard={discard}
        error={!valid || (failed && !busy)}
        message={
          !valid ? t("organisation.invalid") : failed && !busy ? t("state.saveFailed") : undefined
        }
      />
    </form>
  );
}

function useCompanyProfile() {
  const load = useLoad(() => api.company());
  const save = useAction();
  const [form, setForm] = useState<CompanyProfile>();
  useEffect(() => {
    if (load.data) setForm(load.data);
  }, [load.data]);
  const data = load.data;
  const dirty = Boolean(form && data) && JSON.stringify(form) !== JSON.stringify(data);
  const emailError = (value: string | undefined) =>
    value?.trim() && !EMAIL_RE.test(value.trim()) ? true : undefined;
  const invalid = {
    billingEmail: emailError(form?.billingEmail),
    certifiedEmail: emailError(form?.certifiedEmail),
  };
  const valid = !invalid.billingEmail && !invalid.certifiedEmail;

  function change(key: Exclude<keyof CompanyProfileUpdate, "revision">, value: string) {
    setForm((current) => current && { ...current, [key]: value });
  }

  async function submit(): Promise<SaveOutcome> {
    if (!form || !dirty) return "unchanged";
    if (!valid) return "failed";
    const body: CompanyProfileUpdate = {
      revision: form.revision,
      legalName: form.legalName.trim(),
      billingEmail: form.billingEmail.trim(),
      vatId: form.vatId.trim(),
      taxId: form.taxId.trim(),
      addressLine1: form.addressLine1.trim(),
      addressLine2: form.addressLine2.trim(),
      postalCode: form.postalCode.trim(),
      city: form.city.trim(),
      region: form.region.trim(),
      countryCode: form.countryCode,
      recipientCode: form.recipientCode.trim(),
      certifiedEmail: form.certifiedEmail.trim(),
    };
    const saved = await save.run(() => api.updateCompany(body));
    if (!saved) return "failed";
    load.setData(saved);
    return "saved";
  }

  return {
    load,
    form,
    change,
    dirty,
    valid,
    invalid,
    busy: save.busy,
    error: save.error,
    submit,
    discard: () => {
      if (data) setForm(data);
      save.setError(undefined);
    },
    reload: () => {
      save.setError(undefined);
      void load.reload();
    },
  };
}

type CompanyState = ReturnType<typeof useCompanyProfile>;

function CompanySections({ company, disabled }: { company: CompanyState; disabled?: boolean }) {
  const t = useT();
  const { form } = company;
  const countries = useMemo(() => {
    const names = new Intl.DisplayNames("en", { type: "region" });
    return COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }, []);

  const detailsHint = `${t("company.identityHint")} ${t("company.optional")}`;
  if (company.load.error && !company.load.data)
    return (
      <OrgSection title={t("company.identity")} hint={detailsHint}>
        <ErrorNote
          title={t("company.loadError")}
          error={company.load.error}
          onRetry={company.reload}
        />
      </OrgSection>
    );
  if (!form)
    return (
      <>
        <OrgSection title={t("company.identity")} hint={detailsHint}>
          <OrgSectionSkeleton fields={4} />
        </OrgSection>
        <OrgSection title={t("company.address")} hint={t("company.addressHint")}>
          <OrgSectionSkeleton fields={3} />
        </OrgSection>
      </>
    );

  const conflict =
    company.error instanceof ApiError && company.error.code === "company_profile_changed";
  const input = (
    key: TextKey,
    maxLength: number,
    options: { autoComplete?: string; type?: string; error?: string; hint?: string } = {},
  ) => (
    <Field label={t(`company.${key}`)} error={options.error} hint={options.hint}>
      <Input
        value={form[key]}
        onChange={(e) => company.change(key, e.target.value)}
        maxLength={maxLength}
        autoComplete={options.autoComplete ?? "off"}
        type={options.type ?? "text"}
        invalid={Boolean(options.error)}
        disabled={disabled}
      />
    </Field>
  );
  const showItaly = form.countryCode === "IT" || form.recipientCode || form.certifiedEmail;

  return (
    <>
      <OrgSection title={t("company.identity")} hint={detailsHint}>
        {company.error ? (
          <Alert
            tone="danger"
            title={conflict ? t("company.conflictTitle") : undefined}
            action={
              <Button size="sm" icon="refresh" onClick={company.reload}>
                {t("company.reload")}
              </Button>
            }
          >
            {conflict ? t("company.conflict") : errorMessage(company.error)}
          </Alert>
        ) : null}
        <div className="grid-2 org-grid">
          {input("legalName", 200, { autoComplete: "organization" })}
          {input("billingEmail", 254, {
            autoComplete: "billing email",
            type: "email",
            error: company.invalid.billingEmail ? t("company.invalidEmail") : undefined,
          })}
          {input("vatId", 50)}
          {input("taxId", 50)}
        </div>
        <p className="hint">{t("company.taxHint")}</p>
      </OrgSection>

      <OrgSection title={t("company.address")} hint={t("company.addressHint")}>
        {input("addressLine1", 200, { autoComplete: "billing address-line1" })}
        {input("addressLine2", 200, { autoComplete: "billing address-line2" })}
        <div className="grid-2 org-grid">
          {input("city", 100, { autoComplete: "billing address-level2" })}
          {input("region", 100, { autoComplete: "billing address-level1" })}
          {input("postalCode", 32, { autoComplete: "billing postal-code" })}
          <Field label={t("company.countryCode")}>
            <select
              value={form.countryCode}
              onChange={(e) => company.change("countryCode", e.target.value)}
              autoComplete="billing country"
              disabled={disabled}
            >
              <option value="">{t("company.chooseCountry")}</option>
              {countries.map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </OrgSection>

      {showItaly && (
        <OrgSection title={t("company.italy")} hint={t("company.italyHint")}>
          <div className="grid-2 org-grid">
            {input("recipientCode", 7)}
            {input("certifiedEmail", 254, {
              type: "email",
              error: company.invalid.certifiedEmail ? t("company.invalidEmail") : undefined,
            })}
          </div>
        </OrgSection>
      )}
    </>
  );
}

/** The invoicing details on the Billing page, with a link to edit them. */
export function CompanyBillingCard({ stripe = false }: { stripe?: boolean }) {
  const t = useT();
  const { data, error, reload } = useLoad(() => api.company());
  const edit = (
    <Link className={buttonClass({ variant: "ghost", size: "sm" })} to="/app/company">
      {t("organisation.edit")}
    </Link>
  );
  const address = data
    ? [
        data.addressLine1,
        data.addressLine2,
        [data.postalCode, data.city].filter(Boolean).join(" "),
        data.region,
        data.countryCode,
      ]
        .filter(Boolean)
        .join(", ")
    : "";
  const empty =
    data && !data.legalName && !data.billingEmail && !data.vatId && !data.taxId && !address;
  return (
    <Card
      title={t("company.billingTitle")}
      description={t(stripe ? "billing.stripeDetails" : "company.billingDescription")}
      actions={data && !empty ? edit : undefined}
      className="org-billing-card"
    >
      {error && !data ? (
        <ErrorNote title={t("company.loadError")} error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="stack-sm" aria-busy="true">
          <Skeleton height={16} width="70%" />
          <Skeleton height={16} width="55%" />
          <Skeleton height={16} width="80%" />
        </div>
      ) : empty ? (
        <Empty
          compact
          icon="list"
          title={t("company.notSetTitle")}
          action={
            <Link className={buttonClass({ size: "sm" })} to="/app/company">
              {t("company.add")}
            </Link>
          }
        >
          {t("company.notSet")}
        </Empty>
      ) : (
        <KeyValue
          items={[
            {
              label: t("company.legalName"),
              value: data.legalName || <span className="muted">{t("company.notSet")}</span>,
            },
            ...(data.billingEmail
              ? [{ label: t("company.billingEmail"), value: data.billingEmail }]
              : []),
            ...(data.vatId
              ? [{ label: t("company.vatId"), value: <span className="mono">{data.vatId}</span> }]
              : []),
            ...(data.taxId
              ? [{ label: t("company.taxId"), value: <span className="mono">{data.taxId}</span> }]
              : []),
            ...(address ? [{ label: t("company.address"), value: address }] : []),
            ...(data.recipientCode
              ? [
                  {
                    label: t("company.recipientCode"),
                    value: <span className="mono">{data.recipientCode}</span>,
                  },
                ]
              : []),
            ...(data.certifiedEmail
              ? [{ label: t("company.certifiedEmail"), value: data.certifiedEmail }]
              : []),
          ]}
        />
      )}
    </Card>
  );
}
