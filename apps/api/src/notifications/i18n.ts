import { Settings } from "luxon";

// Dates read in English whatever the server's language.
Settings.defaultLocale = "en";

/** Strings for emails and invites. Keys mirror the web app's texts where they overlap. */
export const MESSAGES = {
  booked_subject: "Booked: {title}",
  booked_heading: "Your meeting is booked",
  booked_body: "The invite is attached, so the meeting opens in the calendar you already use.",
  requested_subject: "Requested: {title}",
  requested_heading: "Your request was sent",
  requested_body: "{host} will confirm the time. You will receive another email once they do.",
  host_booked_subject: "New booking: {title}",
  host_booked_heading: "{attendee} booked a meeting with you",
  host_requested_subject: "Booking request: {title}",
  host_requested_heading: "{attendee} requested a meeting",
  host_requested_body: "Accept or reject the request in Marscal.",
  confirmed_subject: "Confirmed: {title}",
  confirmed_heading: "Your meeting is confirmed",
  confirmed_body:
    "{host} accepted your request. The invite is attached, so the meeting opens in the calendar you already use.",
  rejected_subject: "Declined: {title}",
  rejected_heading: "The host declined your request",
  rejected_body: "{host} cannot meet at this time.",
  cancelled_subject: "Cancelled: {title}",
  cancelled_heading: "This meeting was cancelled",
  cancelled_body_attendee: "You cancelled this meeting.",
  cancelled_body_host: "{host} cancelled this meeting.",
  cancelled_body_guest: "{attendee} cancelled this meeting.",
  cancelled_body_ics: "The attached update removes it from your calendar.",
  seat_cancelled_heading: "{attendee} cancelled their place",
  seat_cancelled_body: "The meeting goes ahead for everyone else.",
  link_subject: "New meeting link for {title}",
  link_heading: "Your new meeting link",
  link_body:
    "The date and time are the same. Use the new link below. The updated calendar invite is attached.",
  link_late_guest: "The meeting link follows in another email.",
  link_late_host:
    "{provider} has not created the meeting link yet. Marscal keeps trying and sends it to everyone. You can also add a link yourself in Bookings.",
  rescheduled_subject: "Rescheduled: {title}",
  rescheduled_heading: "The meeting has a new time",
  rescheduled_body: "The updated invite is attached, so your calendar moves the meeting for you.",
  seat_subject: "New attendee: {title}",
  seat_heading: "{attendee} joined the meeting",
  added_subject: "Invitation: {title}",
  added_heading: "{inviter} added you to this meeting",
  added_body:
    "The invite is attached, so the meeting opens in the calendar you already use. Your link shows the meeting and lets you leave it.",
  added_body_pending:
    "{host} still has to confirm the time. You will receive another email once they do.",
  removed_subject: "No longer attending: {title}",
  removed_heading: "You are no longer invited to this meeting",
  left_heading: "You left this meeting",
  host_added_subject: "Attendee added: {title}",
  host_added_heading: "{attendee} was added to the meeting",
  host_added_body: "{inviter} added them.",
  host_removed_subject: "Attendee removed: {title}",
  host_removed_heading: "{attendee} is no longer attending",
  reschedule_request_subject: "Please pick a new time: {title}",
  reschedule_request_heading: "{host} asked you to pick a new time",
  reschedule_request_body:
    "The time below no longer works. The attached update removes it from your calendar.",
  label_what: "What",
  label_when: "When",
  label_who: "Who",
  label_where: "Where",
  label_notes: "Notes",
  label_reason: "Reason",
  label_email: "Email",
  status_confirmed: "Confirmed",
  status_pending: "Pending",
  status_cancelled: "Cancelled",
  status_declined: "Declined",
  status_new_time: "Needs a new time",
  location_video: "Video call",
  location_link: "Online meeting",
  location_in_person: "In person",
  location_phone: "Phone call",
  location_phone_attendee: "{host} will call you",
  location_phone_host: "Call {attendee}",
  time_range: "{start} to {end}",
  duration_with: "{duration} with {names}",
  you: "{name} (you)",
  action_manage: "Reschedule or cancel",
  action_view: "View or leave",
  action_pick_time: "Pick a new time",
  action_book_again: "Book another time",
  action_add_calendar: "Add to calendar",
  action_join: "Join",
  action_open: "Open in Marscal",
  reply_to: "Reply to this email to reach {name} directly.",
  login_code_subject: "Your sign in code: {code}",
  login_code_heading: "Your sign in code",
  login_code_body: "Enter this code on the sign in page to continue to {instance}.",
  login_code_expiry: "This code expires in 10 minutes.",
  login_code_note_title: "Did not ask for this code?",
  login_code_note_body:
    "You can ignore this email. Nobody can sign in without the code. Never share it, not even with your administrator.",
  login_sso_subject: "Sign in to {instance}",
  login_sso_heading: "Your account uses single sign on",
  login_sso_body:
    "Someone asked for a sign in code for this address. Your account signs in through {provider}, so no code was sent. If it was not you, you can ignore this email.",
  login_sso_action: "Sign in with {provider}",
  invite_subject: "You're invited to {instance}",
  invite_heading: "You're invited to {instance}",
  invite_body_code:
    "Join your organisation on Marscal. Sign in with a code sent to this address or with your company account.",
  invite_body_sso:
    "Join your organisation on Marscal. Sign in with your company account using this verified email address.",
  invite_action: "Join Marscal",
  invite_aside: "Your invitation expires in 7 days. No paid subscription is started.",
  recovery_subject: "{code} is your Marscal recovery code",
  recovery_heading: "Confirm email recovery",
  recovery_body:
    "Enter this code to confirm this address, so you can sign in to {instance} if your SSO provider is unavailable.",
  recovery_expiry: "This code expires in 10 minutes.",
  recovery_note_title: "Did not ask for this change?",
  recovery_note_body:
    "You can ignore this email. Never share the code, not even with your administrator.",
  calendar_failing_subject: "Reconnect {account}: your calendar is not being checked",
  calendar_failing_heading: "Reconnect your calendar",
  calendar_failing_body:
    "{instance} can no longer read the calendars of {account}. Until you reconnect it, guests can book times when you are busy there.",
  calendar_failing_action: "Open your calendars",
  why_calendar:
    "You received this email because {account} is connected to your {instance} account.",
  footer: "Sent by {instance} through Marscal",
  footer_marscal: "Sent by Marscal",
  why_attendee: "You received this email about your booking for {title} at {page}.",
  why_private: "Its links are private to you, so please do not forward this email.",
  why_added: "You received this email because someone added you to {title} at {page}.",
  why_host: "You received this email because you host {title} on {instance}.",
  why_login: "You received this email because someone asked to sign in to {instance} with {email}.",
  why_workflow: "You received this email because of an automation on {instance}.",
  why_invite: "You received this email because an administrator invited {email} to {instance}.",
  why_recovery:
    "You received this email because someone asked to use {email} for email recovery on {instance}.",
} as const;

export type MessageKey = keyof typeof MESSAGES;

export function t(key: MessageKey, vars: Record<string, string> = {}): string {
  return MESSAGES[key].replace(/\{(\w+)\}/g, (_, name: string) => vars[name] ?? `{${name}}`);
}
