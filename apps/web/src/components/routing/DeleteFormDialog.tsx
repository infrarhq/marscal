import type { RoutingForm } from "@marscal/contracts";
import { publicPath } from "@marscal/contracts";
import { useState } from "react";
import { api } from "../../api";
import { plural, useT } from "../../i18n";
import { useMe } from "../../session";
import { apiErrorText } from "../teams/util";
import { Button, ConsequenceList, Dialog, ErrorNote } from "../ui";

/**
 * Confirms deleting a routing form: names it, says what stops working and how
 * many responses go with it. Errors stay in the dialog.
 */
export function DeleteFormDialog({
  form,
  onClose,
  onDeleted,
  onReview,
}: {
  form: RoutingForm;
  onClose: () => void;
  onDeleted: () => void;
  /** Offered when the form has responses and they can be opened from here. */
  onReview?: () => void;
}) {
  const t = useT();
  const me = useMe();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const url = `${window.location.host}${publicPath(me.organisationSlug, `/forms/${form.slug}`)}`;

  const confirm = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api.deleteRoutingForm(form.id);
      onDeleted();
    } catch (err) {
      setError(new Error(apiErrorText(t, err)));
      setBusy(false);
    }
  };

  return (
    <Dialog
      size="sm"
      tone="danger"
      title={t("forms.delete.title", { name: form.name })}
      description={t("forms.delete.lead")}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button variant="destructive" loading={busy} onClick={() => void confirm()}>
            {busy ? t("forms.delete.deleting") : t("forms.delete.confirm")}
          </Button>
        </>
      }
    >
      <div className="stack">
        <ConsequenceList
          items={[
            { icon: "link", text: t("forms.delete.link", { url }) },
            {
              icon: "list",
              text:
                form.responseCount > 0 ? (
                  <>
                    {plural(t, "forms.delete.responses", form.responseCount)}{" "}
                    {onReview && (
                      <button type="button" className="link-btn" onClick={onReview} disabled={busy}>
                        {t("forms.delete.review")}
                      </button>
                    )}
                  </>
                ) : (
                  t("forms.delete.noResponses")
                ),
            },
          ]}
        />
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
