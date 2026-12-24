import type { FastifyBaseLogger } from "fastify";
import nodemailer from "nodemailer";
import type { Config } from "../config.js";

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  /** iCalendar invite, sent as text/calendar so clients show RSVP controls. */
  ics?: { method: "REQUEST" | "CANCEL" | "PUBLISH"; content: string };
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

export class SmtpMailer implements Mailer {
  private readonly transport;

  constructor(private readonly smtp: NonNullable<Config["smtp"]>) {
    this.transport = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: smtp.user ? { user: smtp.user, pass: smtp.password ?? "" } : undefined,
    });
  }

  async send(m: MailMessage): Promise<void> {
    await this.transport.sendMail({
      from: this.smtp.from,
      to: m.to,
      replyTo: m.replyTo,
      subject: m.subject,
      html: m.html,
      text: m.text,
      icalEvent: m.ics
        ? { method: m.ics.method, filename: "invite.ics", content: m.ics.content }
        : undefined,
    });
  }
}

/** Used when SMTP is not configured: logs instead of sending. */
export class LogMailer implements Mailer {
  constructor(private readonly log: FastifyBaseLogger) {}

  async send(m: MailMessage): Promise<void> {
    this.log.info({ to: m.to, subject: m.subject }, "email not sent: SMTP is not configured");
  }
}

/** Test double that keeps messages in memory. */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];

  async send(m: MailMessage): Promise<void> {
    this.sent.push(m);
  }
}
