import { useState } from "react";
import { useT } from "../../i18n";
import { Button, Checkbox, Dialog, ErrorNote, Field, useAction, useToast } from "../ui";

/**
 * Adds someone to an existing booking. Shared by the host inspector and the
 * guest's manage page; the caller sends the request. `seriesLabel` offers the
 * later occurrences of a recurring booking as well.
 */
export function AddAttendeeDialog({
  description,
  seriesLabel,
  className,
  onSubmit,
  onClose,
  onDone,
}: {
  description: string;
  seriesLabel?: string;
  className?: string;
  onSubmit: (person: { name: string; email: string }, series: boolean) => Promise<void>;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [series, setSeries] = useState(false);
  const ready = name.trim() !== "" && /^\S+@\S+\.\S+$/.test(email.trim());

  async function submit() {
    if (!ready) return;
    const ok = await run(async () => {
      await onSubmit({ name: name.trim(), email: email.trim() }, !!seriesLabel && series);
      return true;
    });
    if (ok) {
      toast(t("attendees.add.done", { name: name.trim() }), "success");
      onDone();
    }
  }

  return (
    <Dialog
      size="sm"
      className={className}
      title={t("attendees.add.title")}
      description={description}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("attendees.keep")}
          </Button>
          <Button variant="primary" loading={busy} disabled={!ready} onClick={() => void submit()}>
            {busy ? t("attendees.add.busy") : t("attendees.add.confirm")}
          </Button>
        </>
      }
    >
      <form
        className="bk-dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label={t("attendees.add.name")} htmlFor="add-attendee-name">
          <input
            id="add-attendee-name"
            value={name}
            maxLength={200}
            autoComplete="off"
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field
          label={t("attendees.add.email")}
          hint={t("attendees.add.emailHint")}
          htmlFor="add-attendee-email"
        >
          <input
            id="add-attendee-email"
            type="email"
            value={email}
            maxLength={320}
            autoComplete="off"
            disabled={busy}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        {seriesLabel && (
          <Checkbox checked={series} onChange={setSeries} disabled={busy} label={seriesLabel} />
        )}
        <ErrorNote error={error} />
        {/* Enter submits the form. */}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  );
}

/** Removes an added person, or lets an added person leave (`self`). */
export function RemoveAttendeeDialog({
  name,
  self,
  seriesLabel,
  className,
  onSubmit,
  onClose,
  onDone,
}: {
  name: string;
  self?: boolean;
  seriesLabel?: string;
  className?: string;
  onSubmit: (series: boolean) => Promise<void>;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [series, setSeries] = useState(false);

  async function submit() {
    const ok = await run(async () => {
      await onSubmit(!!seriesLabel && series);
      return true;
    });
    if (ok) {
      toast(self ? t("attendees.leave.done") : t("attendees.remove.done", { name }), "success");
      onDone();
    }
  }

  return (
    <Dialog
      size="sm"
      tone="danger"
      className={className}
      title={self ? t("attendees.leave.title") : t("attendees.remove.title", { name })}
      description={self ? t("attendees.leave.description") : t("attendees.remove.description")}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("attendees.keep")}
          </Button>
          <Button variant="destructive" loading={busy} onClick={() => void submit()}>
            {self ? t("attendees.leave.confirm") : t("attendees.remove.confirm")}
          </Button>
        </>
      }
    >
      {(seriesLabel || !!error) && (
        <div className="bk-dialog-form">
          {seriesLabel && (
            <Checkbox checked={series} onChange={setSeries} disabled={busy} label={seriesLabel} />
          )}
          <ErrorNote error={error} />
        </div>
      )}
    </Dialog>
  );
}
