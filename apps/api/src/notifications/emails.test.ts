import { describe, expect, it } from "vitest";
import { loginCodeEmail, loginSsoNoticeEmail } from "./account-emails.js";
import type { AttendeeDetails, BookingDetails, HostDetails } from "./booking-details.js";
import { bookingEmails } from "./booking-emails.js";
import { renderEmail } from "./email-layout.js";
import { MESSAGES, t } from "./i18n.js";

const ctx = {
  instanceName: "Acme EU",
  publicUrl: "https://cal.example.com",
  secret: Buffer.alloc(32, 7),
};

const host = (over: Partial<HostDetails> = {}): HostDetails => ({
  id: "h1",
  name: "Giulia Rossi",
  email: "giulia@example.com",
  timezone: "Europe/Rome",
  isOrganizer: true,
  timeFormat: 24,
  hasDestinationCalendar: false,
  ...over,
});

const guest = (over: Partial<AttendeeDetails> = {}): AttendeeDetails => ({
  id: "a1",
  name: "Jonas <Lindqvist>",
  email: "jonas@example.com",
  timezone: "Europe/Rome",
  notes: "Line one\nLine two",
  responses: { company: "Fjord" },
  cancelledAt: null,
  addedBy: null,
  addedByName: null,
  ...over,
});

const booking = (over: Partial<BookingDetails> = {}): BookingDetails => ({
  id: "b1",
  uid: "bk1",
  icalUid: "bk1@marscal",
  icalSequence: 0,
  title: "Intro call",
  startAt: new Date("2025-10-28T09:30:00Z"),
  endAt: new Date("2025-10-28T10:00:00Z"),
  status: "accepted",
  location: { kind: "video", value: "https://meet.example.com/abc" },
  cancellationReason: null,
  seatsTotal: null,
  recurrenceId: null,
  rescheduledFrom: null,
  eventType: {
    id: "e1",
    slug: "intro",
    title: "Intro call",
    teamId: null,
    userId: "h1",
    questions: [{ id: "company", type: "text", label: "Company" }],
    bookingPath: "/giulia/intro",
  },
  hosts: [host()],
  attendees: [guest()],
  ...over,
});

const HEX = /(?<!&)#[0-9a-f]{3,8}\b/gi;
// Every colour an email may use: Infrar palette values only (docs/brand.md).
const PALETTE = new Set(
  [
    "#FFFFFF",
    "#FBFAF9",
    "#F3F2F1",
    "#EAE8E7",
    "#D7D6D4",
    "#918E8D",
    "#747170",
    "#5A5756",
    "#141313",
    "#D42C50",
    "#DE4688",
    "#0660B7",
    "#D3F1D9",
    "#259F56",
    "#016C34",
    "#FFE2CA",
    "#EC8904",
    "#5B3100",
  ].map((c) => c.toLowerCase()),
);

describe("email layout", () => {
  it("renders a centred 560px card with the logo, palette colours and system font fallbacks", () => {
    const [m] = bookingEmails(ctx, { type: "created" }, booking());
    const html = m?.html ?? "";
    expect(html).toContain("max-width:560px");
    expect(html).toContain('src="https://cal.example.com/brand/logo-email.png"');
    expect(html).toContain("'Host Grotesk',-apple-system");
    expect(html).toContain("'Space Grotesk',-apple-system");
    expect(html).not.toMatch(/<link|@import|@font-face|var\(--/);
    for (const c of html.match(HEX) ?? []) expect(PALETTE).toContain(c.toLowerCase());
    // The logo-only colour is never used in the UI.
    expect(html.toLowerCase()).not.toContain("#1a1918");
  });

  it("escapes every value it prints", () => {
    const [m] = bookingEmails(ctx, { type: "created" }, booking());
    expect(m?.html).toContain("Jonas &lt;Lindqvist&gt;");
    expect(m?.html).not.toContain("<Lindqvist>");
  });

  it("keeps the plain text twin in label and value lines", () => {
    const out = renderEmail(ctx, {
      heading: "Heading",
      intro: "Intro",
      rows: [
        ["What", "Call"],
        ["Empty", ""],
      ],
      action: { label: "Open", url: "https://x.test/a" },
      links: [{ label: "More", url: "https://x.test/b" }],
    });
    expect(out.text).toContain("Heading\nIntro");
    expect(out.text).toContain("What: Call");
    expect(out.text).not.toContain("Empty");
    expect(out.text).toContain("Open: https://x.test/a\nMore: https://x.test/b");
    expect(out.text).toContain("Sent by Acme EU through Marscal");
  });

  it("links bare addresses in free text, as workflow bodies have", () => {
    const out = renderEmail(ctx, {
      heading: "Reminder",
      intro: "Hello\n\nJoin at https://meet.example.com/abc.",
      rows: [],
    });
    expect(out.html).toContain(
      '<a href="https://meet.example.com/abc" style="color:#0660B7;text-decoration:underline">https://meet.example.com/abc</a>.',
    );
    expect(out.html.match(/<p style/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("leaves quotes and ampersands around an address out of the link", () => {
    const out = renderEmail(ctx, {
      heading: "Reminder",
      intro: `Open "https://x.test/a?b=1&c=2" or 'https://x.test/d'`,
      rows: [],
    });
    expect(out.html).toContain('&quot;<a href="https://x.test/a?b=1&amp;c=2"');
    expect(out.html).toContain(">https://x.test/a?b=1&amp;c=2</a>&quot;");
    expect(out.html).toContain('&#39;<a href="https://x.test/d"');
  });

  it("shows the organisation's logo and name in place of ours", () => {
    const logo = { url: "https://cal.example.com/api/public/images/1", width: 150, height: 40 };
    const organisation = { name: 'Acme "Studio"', logo };
    const out = renderEmail({ ...ctx, organisation }, { heading: "x", rows: [] });
    expect(out.html).toContain(
      `<img src="${logo.url}" width="150" height="40" alt="Acme &quot;Studio&quot;"`,
    );
    expect(out.html).not.toContain("logo-email.png");
    expect(out.text).toContain('Sent by Acme "Studio" through Marscal');
  });

  it("says plainly who sent it on an unnamed instance", () => {
    const out = renderEmail({ ...ctx, instanceName: "marscal" }, { heading: "x", rows: [] });
    expect(out.text).toContain("Sent by Marscal");
  });
});

describe("booking emails", () => {
  it("gives a confirmed guest the calendar file, the manage link and a reply hint", () => {
    const [toGuest, toHost] = bookingEmails(ctx, { type: "created" }, booking());
    expect(toGuest?.to).toBe("jonas@example.com");
    expect(toGuest?.text).toMatch(
      /Add to calendar: https:\/\/cal\.example\.com\/api\/public\/bookings\/bk1\/ics\?token=\S+/,
    );
    expect(toGuest?.text).toMatch(
      /Reschedule or cancel: https:\/\/cal\.example\.com\/booking\/bk1\?token=\S+/,
    );
    expect(toGuest?.text).toContain("Reply to this email to reach Giulia Rossi directly.");
    expect(toGuest?.html).toContain("Confirmed");
    expect(toGuest?.html).toContain('href="https://meet.example.com/abc"');
    expect(toGuest?.ics?.method).toBe("REQUEST");
    expect(toHost?.text).toContain("Company: Fjord");
    expect(toHost?.text).toContain("Open in Marscal: https://cal.example.com/app/bookings");
    expect(toHost?.html).toContain("Line one<br>Line two");
  });

  it("titles the ticket with the event type, not the calendar title with names", () => {
    const [toGuest] = bookingEmails(
      ctx,
      { type: "created" },
      booking({ title: "Intro call (Giulia Rossi, Jonas)" }),
    );
    expect(toGuest?.html).not.toContain("Intro call (Giulia Rossi");
    expect(toGuest?.text).toContain("What: Intro call\n");
  });

  it("leads a pending request with managing it, without a calendar file", () => {
    const [toGuest] = bookingEmails(ctx, { type: "created" }, booking({ status: "pending" }));
    expect(toGuest?.subject).toBe("Requested: Intro call");
    expect(toGuest?.text).not.toContain("/ics?");
    expect(toGuest?.text).toMatch(/^Reschedule or cancel: /m);
    expect(toGuest?.html).toContain("Pending");
    // Nothing to join until the host confirms the time.
    expect(toGuest?.html).not.toContain('href="https://meet.example.com/abc"');
  });

  it("strikes a cancelled meeting through and offers to book again", () => {
    const msgs = bookingEmails(
      ctx,
      { type: "cancelled", by: "attendee", reason: "Conflict" },
      booking({ status: "cancelled" }),
    );
    const toGuest = msgs.find((m) => m.to === "jonas@example.com");
    const toHost = msgs.find((m) => m.to === "giulia@example.com");
    expect(toGuest?.text).toContain("You cancelled this meeting.");
    expect(toGuest?.text).toContain("Book another time: https://cal.example.com/giulia/intro");
    expect(toGuest?.html).toContain("line-through");
    expect(toGuest?.html).not.toContain('href="https://meet.example.com/abc"');
    expect(toHost?.text).toContain("Jonas <Lindqvist> cancelled this meeting.");
    expect(toHost?.text).toContain("Reason: Conflict");
    expect(toHost?.ics?.method).toBe("CANCEL");
  });

  it("asks for a new time with a link to the booking page", () => {
    const [m] = bookingEmails(
      ctx,
      { type: "reschedule_requested", reason: "Sick" },
      booking({ status: "cancelled" }),
    );
    expect(m?.subject).toBe("Please pick a new time: Intro call");
    expect(m?.text).toContain("Pick a new time: https://cal.example.com/giulia/intro");
    expect(m?.html).toContain("Needs a new time");
    expect(m?.ics?.method).toBe("CANCEL");
  });

  it("writes in English with the reader's clock", () => {
    const b = booking({
      hosts: [host({ timeFormat: 12 })],
    });
    const [toGuest, toHost] = bookingEmails(ctx, { type: "created" }, b);
    expect(toGuest?.subject).toBe("Booked: Intro call");
    expect(toGuest?.html).toContain('lang="en"');
    expect(toGuest?.html).toContain("Add to calendar");
    expect(toHost?.html).toContain(">10:30<span");
    expect(toHost?.html).toContain("AM</span>");
  });

  it("sends nothing for a booking that was cancelled or declined before the job ran", () => {
    for (const status of ["cancelled", "rejected"] as const) {
      expect(bookingEmails(ctx, { type: "created" }, booking({ status }))).toEqual([]);
      expect(bookingEmails(ctx, { type: "confirmed" }, booking({ status }))).toEqual([]);
      expect(bookingEmails(ctx, { type: "rescheduled" }, booking({ status }))).toEqual([]);
    }
    const seatGone = booking({ attendees: [guest({ cancelledAt: new Date() })] });
    expect(bookingEmails(ctx, { type: "seat_added", attendeeId: "a1" }, seatGone)).toEqual([]);
    // The cancellation itself still goes out.
    expect(
      bookingEmails(ctx, { type: "cancelled", by: "host" }, booking({ status: "cancelled" })),
    ).toHaveLength(2);
  });

  it("invites an added person with a view link and tells the hosts who added them", () => {
    const added = guest({
      id: "a2",
      name: "Marta",
      email: "marta@example.com",
      notes: "",
      responses: {},
      addedBy: "attendee",
      addedByName: "Jonas",
    });
    const b = booking({ attendees: [guest(), added] });
    const [toAdded, toHost] = bookingEmails(
      ctx,
      { type: "attendee_added", attendeeId: "a2", by: "attendee" },
      b,
    );
    expect(toAdded?.to).toBe("marta@example.com");
    expect(toAdded?.subject).toBe("Invitation: Intro call");
    expect(toAdded?.html).toContain("Jonas added you to this meeting");
    expect(toAdded?.html).toContain("View or leave");
    expect(toAdded?.html).not.toContain("Reschedule or cancel");
    expect(toAdded?.ics?.method).toBe("REQUEST");
    expect(toHost?.to).toBe("giulia@example.com");
    expect(toHost?.subject).toBe("Attendee added: Intro call");
    expect(toHost?.html).toContain("Jonas added them.");
    expect(toHost?.ics?.content).toContain("marta@example.com");
  });

  it("sends the removed person a cancellation and the hosts an update", () => {
    const gone = guest({
      id: "a2",
      name: "Marta",
      email: "marta@example.com",
      addedBy: "host",
      addedByName: "Giulia Rossi",
      cancelledAt: new Date(),
    });
    const b = booking({ attendees: [guest(), gone] });
    const [toGone, toHost] = bookingEmails(
      ctx,
      { type: "attendee_removed", attendeeId: "a2", by: "self" },
      b,
    );
    expect(toGone?.html).toContain("You left this meeting");
    expect(toGone?.ics?.method).toBe("CANCEL");
    expect(toGone?.html).not.toContain("Book another time");
    expect(toHost?.subject).toBe("Attendee removed: Intro call");
    expect(toHost?.ics?.method).toBe("REQUEST");
    expect(toHost?.ics?.content).not.toContain("marta@example.com");
    // Someone who already left is not told again when the booking is cancelled.
    const cancelled = bookingEmails(
      ctx,
      { type: "cancelled", by: "attendee" },
      booking({ status: "cancelled", attendees: [guest(), gone] }),
    );
    expect(cancelled.map((m) => m.to)).not.toContain("marta@example.com");
    expect(cancelled[0]?.html).toContain("You cancelled this meeting.");
  });

  it("does not attach a second invite for hosts whose calendar marscal writes to", () => {
    const b = booking({ hosts: [host({ hasDestinationCalendar: true })] });
    const toHost = bookingEmails(ctx, { type: "created" }, b).find(
      (m) => m.to === "giulia@example.com",
    );
    expect(toHost?.ics).toBeUndefined();
  });
});

describe("sign in emails", () => {
  it("shows the code large, in two groups, with its expiry and a security note", () => {
    const m = loginCodeEmail(ctx, "giulia@example.com", "482913");
    expect(m.subject).toBe("Your sign in code: 482913");
    expect(m.html).toContain(">482</span>");
    expect(m.html).toContain(">913</span>");
    expect(m.text).toContain("482913\nThis code expires in 10 minutes.");
    expect(m.text).toContain("Did not ask for this code?");
    expect(m.text).toContain(
      "You received this email because someone asked to sign in to Acme EU with giulia@example.com.",
    );
  });

  it("points SSO accounts to their provider", () => {
    const m = loginSsoNoticeEmail(ctx, "giulia@example.com", "Okta");
    expect(m.subject).toBe("Sign in to Acme EU");
    expect(m.text).toContain("Sign in with Okta: https://cal.example.com/login");
  });
});

describe("strings", () => {
  it("never use dashes as punctuation", () => {
    for (const [key, value] of Object.entries(MESSAGES))
      expect(`${key}: ${value}`).not.toMatch(/[\u2013\u2014]| - /);
  });

  it("write the product name with a capital M", () => {
    for (const [key, value] of Object.entries(MESSAGES))
      expect(`${key}: ${value}`).not.toMatch(/\bmarscal\b/);
  });

  it("explain workflow emails", () => {
    const out = renderEmail(ctx, {
      heading: "Reminder",
      rows: [],
      why: t("why_workflow", { instance: ctx.instanceName }),
    });
    expect(out.text).toContain("Sent by Acme EU through Marscal");
    expect(out.text).toContain("You received this email because of an automation on Acme EU.");
    expect(out.html).toContain('alt="Marscal"');
  });
});
