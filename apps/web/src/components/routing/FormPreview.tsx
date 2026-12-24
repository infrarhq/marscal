import type { Question, Responses } from "@marscal/contracts";
import { useState } from "react";
import { useT } from "../../i18n";
import { FormFields } from "../public/FormFields";
import { Button } from "../ui";

/** The public form as guests see it, updating as the author types. */
export function FormPreview({
  name,
  description,
  fields,
}: {
  name: string;
  description: string;
  fields: Question[];
}) {
  const t = useT();
  const [values, setValues] = useState<Responses>({});
  return (
    <aside className="rf-preview" aria-label={t("forms.preview.title")}>
      <div className="rf-preview-head">
        <span className="overline">{t("forms.preview.title")}</span>
        <span className="muted small">{t("forms.preview.lead")}</span>
      </div>
      <div className="rf-preview-card">
        <div className="rf-preview-titles">
          <h3>{name.trim() || t("forms.preview.untitled")}</h3>
          {description.trim() && <p className="text-2">{description.trim()}</p>}
        </div>
        {fields.length === 0 ? (
          <p className="muted small">{t("forms.preview.noFields")}</p>
        ) : (
          <div className="rf-preview-fields">
            <FormFields
              questions={fields.filter((f) => f.label.trim())}
              values={values}
              onChange={setValues}
              idPrefix="preview"
            />
          </div>
        )}
        <Button variant="primary" block disabled title={t("forms.preview.submitDisabled")}>
          {t("public.routing.submit")}
        </Button>
      </div>
    </aside>
  );
}
