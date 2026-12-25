import type { PublicRoutingForm, Responses } from "@marscal/contracts";
import { type FormEvent, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { api } from "../../api";
import { Icon } from "../../components/icons";
import {
  cleanResponses,
  FormFields,
  missingRequired,
  prefillResponses,
} from "../../components/public/FormFields";
import {
  PublicProblem,
  PublicShell,
  publicHref,
  useDocumentTitle,
} from "../../components/public/PublicLayout";
import { Button, ErrorNote, Skeleton, Spinner, useLoad } from "../../components/ui";
import { useT } from "../../i18n";
import { useSession } from "../../session";
import "./public-pages.css";

export function RoutingFormPublicPage({ embedded, slug }: { embedded?: boolean; slug: string }) {
  const organisation = useSession().config?.organisationSlug || undefined;
  const { data, error, reload } = useLoad(
    () => api.publicForm(slug, organisation),
    [slug, organisation],
  );
  useDocumentTitle(data?.name);

  return (
    <PublicShell embedded={embedded} brand={data} narrow>
      {error && !data ? (
        <PublicProblem error={error} onRetry={reload} />
      ) : !data ? (
        <FormSkeleton />
      ) : (
        <RoutingFormView
          key={data.slug}
          form={data}
          organisation={organisation}
          embedded={embedded}
        />
      )}
    </PublicShell>
  );
}

/** Required multiple choice questions with nothing picked, keyed by question id. */
function missingErrors(
  form: PublicRoutingForm,
  values: Responses,
  message: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const q of form.fields) if (missingRequired([q], values)) out[q.id] = message;
  return out;
}

function RoutingFormView({
  form,
  organisation,
  embedded,
}: {
  form: PublicRoutingForm;
  organisation?: string;
  embedded?: boolean;
}) {
  const t = useT();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [values, setValues] = useState<Responses>(() => prefillResponses(form.fields, params));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [error, setError] = useState<unknown>();
  const [message, setMessage] = useState<string | null>(null);

  // Coming back from an outside redirect (back button, page cache) shows the form again.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setRedirecting(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  function change(next: Responses) {
    setValues(next);
    // Clear inline errors as soon as the guest fixes them; never add new ones while typing.
    if (Object.keys(errors).length) {
      const still = missingErrors(form, next, t("pp.form.pickOne"));
      setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => id in still)));
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const missing = missingErrors(form, values, t("pp.form.pickOne"));
    const first = form.fields.find((q) => q.id in missing);
    if (first) {
      setErrors(missing);
      document.getElementById(`rf-${first.id}`)?.focus();
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const result = await api.submitForm(
        form.slug,
        cleanResponses(form.fields, values),
        organisation,
      );
      if (result.type === "message") {
        setMessage(result.message);
      } else if (result.url.startsWith("/") && !result.url.startsWith("//")) {
        navigate(publicHref(result.url, embedded));
      } else {
        setRedirecting(true);
        window.location.href = result.url;
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  if (message !== null) {
    return (
      <div className="pp-form-page pub-fade">
        <div className="pp-form-card pp-form-outcome" role="status">
          <span className="pp-outcome-icon" aria-hidden="true">
            <Icon name="check" size={20} />
          </span>
          <h1 className="pp-outcome-title">{t("pp.form.thanksTitle")}</h1>
          <p>{message.trim() || t("pp.form.thanksText")}</p>
        </div>
      </div>
    );
  }

  if (redirecting) {
    return (
      <div className="pp-form-page pub-fade">
        <div className="pp-form-card pp-form-outcome" aria-busy="true">
          <Spinner label={t("pp.form.redirectingTitle")} />
          <h1 className="pp-outcome-title">{t("pp.form.redirectingTitle")}</h1>
          <p>{t("pp.form.redirectingText")}</p>
        </div>
      </div>
    );
  }

  const description = form.description.trim();
  return (
    <div className={`pp-form-page pub-fade${embedded ? " is-embedded" : ""}`}>
      <header className="pp-form-head">
        <h1 className="pp-form-title">{form.name}</h1>
        {description && <p>{description}</p>}
      </header>
      <form className="pp-form-card" onSubmit={submit} aria-label={form.name}>
        <div className="pp-form-fields">
          <FormFields
            questions={form.fields}
            values={values}
            onChange={change}
            idPrefix="rf"
            disabled={busy}
            errors={errors}
          />
        </div>
        <ErrorNote error={error} />
        <div className="pp-form-foot">
          <p className="pp-form-hint">
            <Icon name="route" size={16} />
            <span>{t("pp.form.hint")}</span>
          </p>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            iconEnd={busy ? undefined : "arrowRight"}
            loading={busy}
          >
            {busy ? t("pp.form.sending") : t("pp.form.submit")}
          </Button>
        </div>
      </form>
    </div>
  );
}

function FormSkeleton() {
  return (
    <div className="pp-form-page" aria-busy="true">
      <div className="pp-form-head">
        <Skeleton height={36} width="55%" radius={8} />
        <Skeleton height={16} width="80%" />
      </div>
      <div className="pp-form-card">
        <div className="pp-form-fields">
          {[0, 1, 2].map((i) => (
            <div key={i} className="stack-sm">
              <Skeleton height={14} width={120} />
              <Skeleton height={44} radius={8} />
            </div>
          ))}
        </div>
        <div className="pp-form-foot">
          <Skeleton height={14} width="45%" />
          <Skeleton height={44} width={128} radius={8} />
        </div>
      </div>
    </div>
  );
}
