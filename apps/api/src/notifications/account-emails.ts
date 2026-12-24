/** Sign in codes, invitations and recovery. */
import { type EmailContext, renderEmail } from "./email-layout.js";
import { t } from "./i18n.js";
import type { MailMessage } from "./mailer.js";

/** The one-time code for passwordless sign in. */
export function loginCodeEmail(ctx: EmailContext, to: string, code: string): MailMessage {
  const vars = { instance: ctx.instanceName, code };
  return {
    to,
    subject: t("login_code_subject", vars),
    ...renderEmail(ctx, {
      heading: t("login_code_heading"),
      intro: t("login_code_body", vars),
      code,
      codeNote: t("login_code_expiry"),
      rows: [],
      note: {
        title: t("login_code_note_title"),
        body: t("login_code_note_body"),
      },
      why: t("why_login", { instance: ctx.instanceName, email: to }),
    }),
  };
}

/** Sent instead of a code when the address belongs to an SSO account. */
export function loginSsoNoticeEmail(ctx: EmailContext, to: string, provider: string): MailMessage {
  const vars = { instance: ctx.instanceName, provider };
  return {
    to,
    subject: t("login_sso_subject", vars),
    ...renderEmail(ctx, {
      heading: t("login_sso_heading"),
      intro: t("login_sso_body", vars),
      rows: [],
      action: { label: t("login_sso_action", vars), url: `${ctx.publicUrl}/login` },
      why: t("why_login", { instance: ctx.instanceName, email: to }),
    }),
  };
}

/** A connected account that Marscal can no longer read: bookings may land on busy times. */
export function calendarFailingEmail(ctx: EmailContext, to: string, account: string): MailMessage {
  const vars = { instance: ctx.instanceName, account };
  return {
    to,
    subject: t("calendar_failing_subject", vars),
    ...renderEmail(ctx, {
      heading: t("calendar_failing_heading"),
      intro: t("calendar_failing_body", vars),
      rows: [],
      action: { label: t("calendar_failing_action"), url: `${ctx.publicUrl}/app/calendars` },
      why: t("why_calendar", vars),
    }),
  };
}

/** Invitations are admitted only after an email code or verified SSO sign in. */
export function invitationEmail(
  ctx: EmailContext,
  to: string,
  emailLogin: boolean,
  invitation?: string,
): MailMessage {
  const vars = { instance: ctx.instanceName, email: to };
  return {
    to,
    subject: t("invite_subject", vars),
    ...renderEmail(ctx, {
      heading: t("invite_heading", vars),
      intro: t(emailLogin ? "invite_body_code" : "invite_body_sso"),
      rows: [],
      action: {
        label: t("invite_action"),
        url: `${ctx.publicUrl}/login?email=${encodeURIComponent(to)}&returnTo=%2Fapp${invitation ? `&invitation=${invitation}` : ""}`,
      },
      aside: t("invite_aside"),
      why: t("why_invite", vars),
    }),
  };
}

/** The code that confirms an address for signing in when the SSO provider is unavailable. */
export function recoveryCodeEmail(ctx: EmailContext, to: string, code: string): MailMessage {
  const vars = { instance: ctx.instanceName, email: to, code };
  return {
    to,
    subject: t("recovery_subject", vars),
    ...renderEmail(ctx, {
      heading: t("recovery_heading"),
      intro: t("recovery_body", vars),
      code,
      codeNote: t("recovery_expiry"),
      rows: [],
      note: {
        title: t("recovery_note_title"),
        body: t("recovery_note_body"),
      },
      why: t("why_recovery", vars),
    }),
  };
}
