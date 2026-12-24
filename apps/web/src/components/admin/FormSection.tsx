import type { ReactNode } from "react";

/** A settings section: title and description on the left, fields on the right. */
export function FormSection({
  title,
  description,
  tone,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** `danger` for a section whose only action is destructive (Disable SSO). */
  tone?: "danger";
  children: ReactNode;
}) {
  return (
    <section className={`adm-form-section${tone === "danger" ? " is-danger" : ""}`}>
      <div className="adm-form-section-head">
        <h2>{title}</h2>
        {description && <p className="muted small">{description}</p>}
      </div>
      <div className="adm-form-section-body">{children}</div>
    </section>
  );
}
