import { useState } from "react";
import { api } from "../../api";
import { useT } from "../../i18n";
import { Button, ConsequenceList, Dialog, ErrorNote } from "../ui";
import { eventColorVars } from "./eventForm";

/** The event as a small chip: colour bar, title and its public link. */
export function EventChip({
  title,
  color,
  path,
}: {
  title: string;
  color: string | null;
  path: string;
}) {
  return (
    <div className="ev-chip-card" style={eventColorVars(color)}>
      <span className="ev-bar" aria-hidden="true" />
      <span className="ev-chip-text">
        <span className="strong truncate">{title}</span>
        <span className="mono muted truncate">{`${window.location.host}${path}`}</span>
      </span>
    </div>
  );
}

/** Delete confirm: names the event and its link, says what happens to bookings. */
export function DeleteEventDialog({
  event,
  onClose,
  onDeleted,
}: {
  event: { id: string; title: string; color: string | null; bookingPath: string };
  onClose: () => void;
  onDeleted: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const remove = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api.deleteEventType(event.id);
      onDeleted();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <Dialog
      size="sm"
      tone="danger"
      title={t("events.delete.title", { title: event.title })}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy} autoFocus>
            {t("action.cancel")}
          </Button>
          <Button variant="destructive" loading={busy} onClick={remove}>
            {t("events.delete.confirm")}
          </Button>
        </>
      }
    >
      <div className="stack">
        <EventChip title={event.title} color={event.color} path={event.bookingPath} />
        <ConsequenceList
          items={[
            { icon: "link", text: t("events.delete.link") },
            { icon: "calendar", text: t("events.delete.bookings") },
          ]}
        />
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

/** Leaving an editor with unsaved changes: stay, discard, or save first. */
export function LeaveDialog({
  onStay,
  onDiscard,
  onSave,
  saving,
  canSave,
}: {
  onStay: () => void;
  onDiscard: () => void;
  onSave: () => void;
  saving: boolean;
  canSave: boolean;
}) {
  const t = useT();
  return (
    <Dialog
      size="sm"
      title={t("events.leave.title")}
      description={t("events.leave.message")}
      onClose={onStay}
      busy={saving}
      footerStart={
        <Button variant="ghost" onClick={onDiscard} disabled={saving}>
          {t("events.leave.discard")}
        </Button>
      }
      footer={
        <>
          <Button onClick={onStay} disabled={saving} autoFocus>
            {t("events.leave.stay")}
          </Button>
          {canSave && (
            <Button variant="primary" loading={saving} onClick={onSave}>
              {saving ? t("action.saving") : t("events.leave.save")}
            </Button>
          )}
        </>
      }
    />
  );
}

/** Duplicating while edits are unsaved: the copy comes from the saved version. */
export function DuplicateDialog({
  onClose,
  onConfirm,
  busy,
}: {
  onClose: () => void;
  onConfirm: () => void;
  busy: boolean;
}) {
  const t = useT();
  return (
    <Dialog
      size="sm"
      title={t("events.duplicateDirty.title")}
      description={t("events.duplicateDirty.message")}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy} autoFocus>
            {t("action.cancel")}
          </Button>
          <Button variant="primary" loading={busy} onClick={onConfirm}>
            {t("action.duplicate")}
          </Button>
        </>
      }
    >
      <p className="small muted">{t("events.duplicateDirty.note")}</p>
    </Dialog>
  );
}
