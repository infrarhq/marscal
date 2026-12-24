import type { Booking } from "@marscal/contracts";
import { DateTime } from "luxon";
import { useState } from "react";
import { api } from "../../api";
import { plural, useT } from "../../i18n";
import { timeFormat } from "../../lib/time";
import { useMe } from "../../session";
import {
  AvatarGroup,
  Button,
  ConsequenceList,
  Dialog,
  ErrorNote,
  Field,
  useAction,
  useToast,
} from "../ui";
import { activeAttendees, capitalize, guestList, locationName } from "./format";

/** Host actions that close a booking and email the guests. */
export type ReasonAction = "reject" | "cancel" | "request-reschedule";

const MAX_REASON = 1000;

/** "16:00 to 16:45" with the times as figures. */
export function TimeRange({
  start,
  end,
  figure,
}: {
  start: string;
  end: string;
  figure: "figure-l" | "figure-m";
}) {
  const t = useT();
  return (
    <>
      <span className={figure}>{start}</span>
      <span className="bk-to">{t("bookings.timeTo")}</span>
      <span className={figure}>{end}</span>
    </>
  );
}

/** The meeting an action affects: title, time figures, date, place and guests. */
export function BookingSummary({ booking: b }: { booking: Booking }) {
  const t = useT();
  const me = useMe();
  const fmt = timeFormat(me.timeFormat === 12);
  const start = DateTime.fromISO(b.startAt, { zone: me.timezone });
  const end = DateTime.fromISO(b.endAt, { zone: me.timezone });
  const names = activeAttendees(b).map((a) => a.name);
  return (
    <div className="bk-summary">
      <div className="bk-summary-text">
        <span className="bk-summary-title">{b.eventTypeTitle ?? b.title}</span>
        <span className="bk-summary-time">
          <TimeRange start={start.toFormat(fmt)} end={end.toFormat(fmt)} figure="figure-m" />
        </span>
        <span className="bk-summary-meta">
          {capitalize(
            start.toFormat(start.year === DateTime.now().year ? "cccc d LLLL" : "cccc d LLLL yyyy"),
          )}
          {" · "}
          {locationName(t, b)}
        </span>
      </div>
      {names.length > 0 && <AvatarGroup names={names} max={3} size="md" />}
    </div>
  );
}

/**
 * Cancel, reject or ask for a new time. Names the meeting and everyone who is
 * emailed. These go through the job outbox and cannot be undone, so the
 * success toast never offers Undo.
 */
export function BookingActionDialog({
  action,
  booking,
  onClose,
  onDone,
}: {
  action: ReasonAction;
  booking: Booking;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [reason, setReason] = useState("");
  const people = activeAttendees(booking);
  const names = guestList(
    t,
    people.map((a) => a.name),
  );
  const count = people.length;
  const title = booking.eventTypeTitle ?? booking.title;
  const lead = count > 0 ? names : t("bookings.noAttendees");

  async function submit() {
    const ok = await run(async () => {
      await api.bookingAction(booking.uid, action, reason.trim() || undefined);
      return true;
    });
    if (ok) {
      toast(
        t(
          action === "reject"
            ? "bookings.toast.rejected"
            : action === "cancel"
              ? "bookings.toast.cancelled"
              : "bookings.toast.rescheduleRequested",
        ),
        "success",
      );
      onDone();
    }
  }

  const notify =
    count === 0
      ? t("bookings.notify.none")
      : plural(
          t,
          action === "reject"
            ? "bookings.notify.rejected"
            : action === "cancel"
              ? "bookings.notify.cancelled"
              : "bookings.notify.reschedule",
          count,
          { names },
        );

  const copy =
    action === "cancel"
      ? {
          title: t("bookings.cancel.title"),
          description: t("bookings.cancel.description", { title, names: lead }),
          consequences: [
            { icon: "mail" as const, text: notify },
            { icon: "calendar" as const, text: t("bookings.cancel.calendars") },
            { icon: "info" as const, text: t("bookings.cancel.final") },
          ],
          label: t("bookings.cancel.label"),
          hint: t("bookings.cancel.hint"),
          dismiss: t("bookings.keep"),
          confirm: busy ? t("bookings.cancel.busy") : t("bookings.action.cancel"),
        }
      : action === "reject"
        ? {
            title: t("bookings.reject.title"),
            description: t("bookings.reject.description", { title, names: lead }),
            consequences: [
              { icon: "mail" as const, text: notify },
              { icon: "info" as const, text: t("bookings.reject.final") },
            ],
            label: t("bookings.reject.label"),
            hint: t("bookings.reject.hint"),
            dismiss: t("bookings.goBack"),
            confirm: busy ? t("bookings.reject.busy") : t("bookings.reject.confirm"),
          }
        : {
            title: t("bookings.reschedule.title"),
            description: t("bookings.reschedule.description", { title, names: lead }),
            consequences: [
              { icon: "calendar" as const, text: t("bookings.reschedule.released") },
              { icon: "mail" as const, text: notify },
              { icon: "info" as const, text: t("bookings.reschedule.final") },
            ],
            label: t("bookings.reschedule.label"),
            hint: t("bookings.reschedule.hint"),
            dismiss: t("bookings.keep"),
            confirm: busy ? t("bookings.reschedule.busy") : t("bookings.reschedule.confirm"),
          };

  return (
    <Dialog
      size="md"
      tone={action === "request-reschedule" ? "default" : "danger"}
      title={copy.title}
      description={copy.description}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {copy.dismiss}
          </Button>
          <Button
            variant={action === "request-reschedule" ? "primary" : "destructive"}
            loading={busy}
            onClick={() => void submit()}
          >
            {copy.confirm}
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
        <BookingSummary booking={booking} />
        <ConsequenceList items={copy.consequences} />
        <Field
          label={copy.label}
          optional
          hint={copy.hint}
          labelEnd={
            <span className="figure-s">
              {t("bookings.counter", { count: reason.length, max: MAX_REASON })}
            </span>
          }
        >
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={MAX_REASON}
            rows={3}
          />
        </Field>
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
