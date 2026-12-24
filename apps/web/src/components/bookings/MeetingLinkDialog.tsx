import { type Booking, type ChangeMeetingLink, meetingLinkUrl } from "@marscal/contracts";
import { useState } from "react";
import { api } from "../../api";
import { useT } from "../../i18n";
import { Button, Dialog, ErrorNote, Field, Radio, useAction, useLoad, useToast } from "../ui";
import { BookingSummary } from "./BookingDialogs";

type Kind = ChangeMeetingLink["location"]["kind"];

export function MeetingLinkDialog({
  booking,
  onClose,
  onDone,
}: {
  booking: Booking;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const { busy, error, run } = useAction();
  const { data, loading, error: calendarError, reload } = useLoad(api.calendars);
  const [choice, setChoice] = useState<Kind>();
  const [input, setInput] = useState("");
  const destination = data?.connections.find(
    (connection) =>
      connection.status === "ok" &&
      connection.calendars.some((c) => c.id === data.destinationCalendarId && !c.readOnly),
  );
  const native =
    destination?.provider === "google" && data?.providers.google
      ? "google_meet"
      : destination?.provider === "microsoft" && data?.providers.microsoft
        ? "microsoft_teams"
        : undefined;
  const kind = choice ?? native ?? "link";
  const url = input.trim();
  const parsed = meetingLinkUrl(url);
  const same = parsed && parsed.href === meetingLinkUrl(booking.location.value)?.href;
  const canSubmit = !loading && (kind !== "link" || (parsed && !same));

  async function submit() {
    if (!canSubmit || busy) return;
    const ok = await run(async () => {
      await api.changeMeetingLink(booking.uid, {
        sequence: booking.icalSequence,
        location: kind === "link" ? { kind, url } : { kind },
      });
      return true;
    });
    if (ok) {
      toast(t("bookings.link.queued"), "success");
      onDone();
    }
  }

  return (
    <Dialog
      size="sm"
      title={t("bookings.link.change")}
      description={t("bookings.link.description")}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("action.cancel")}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!canSubmit}
            onClick={() => void submit()}
          >
            {t("bookings.link.confirm")}
          </Button>
        </>
      }
    >
      <div className="bk-dialog-form" aria-busy={loading}>
        <BookingSummary booking={booking} />
        <ErrorNote error={calendarError} onRetry={reload} />
        {native && (
          <Radio
            name="meeting-link"
            checked={kind === native}
            onChange={() => setChoice(native)}
            label={t(`events.location.${native}`)}
            description={t("bookings.link.native")}
            disabled={busy}
          />
        )}
        {data?.videoHost && (
          <Radio
            name="meeting-link"
            checked={kind === "video"}
            onChange={() => setChoice("video")}
            label={t("bookings.link.generated", { host: data.videoHost })}
            disabled={busy}
          />
        )}
        {!loading && (
          <Radio
            name="meeting-link"
            checked={kind === "link"}
            onChange={() => setChoice("link")}
            label={t("bookings.link.custom")}
            disabled={busy}
          />
        )}
        {!loading && kind === "link" && (
          <Field
            label={t("events.location.url")}
            htmlFor="meeting-url"
            error={
              url &&
              (!parsed ? t("bookings.link.invalid") : same ? t("bookings.link.same") : undefined)
            }
          >
            <input
              id="meeting-url"
              type="url"
              value={input}
              maxLength={2048}
              placeholder="https://"
              autoComplete="off"
              disabled={busy}
              onChange={(e) => {
                setChoice("link");
                setInput(e.target.value);
              }}
            />
          </Field>
        )}
        {data && !native && (
          <p className="small muted">
            {t("bookings.link.calendar")} <a href="/app/calendars">{t("nav.calendars")}</a>
          </p>
        )}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
