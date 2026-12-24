import type { Workflow, WorkflowAction, WorkflowInput, WorkflowTrigger } from "@marscal/contracts";
import { plural, type TFunction } from "../../i18n";
import type { IconName } from "../icons";

export type OffsetUnit = "minutes" | "hours" | "days";
export const OFFSET_UNITS: OffsetUnit[] = ["minutes", "hours", "days"];
export const UNIT_MINUTES: Record<OffsetUnit, number> = { minutes: 1, hours: 60, days: 1440 };
export const MAX_OFFSET_MINUTES = 43200;
/** Triggers in the order they happen around a meeting (also the list grouping order). */
export const TRIGGERS: WorkflowTrigger[] = [
  "before_start",
  "after_end",
  "booked",
  "rescheduled",
  "cancelled",
];
export const ACTIONS: WorkflowAction[] = ["email_attendees", "email_hosts", "email_address"];

export const TRIGGER_ICON: Record<WorkflowTrigger, IconName> = {
  booked: "calendarPlus",
  rescheduled: "repeat",
  cancelled: "x",
  before_start: "clock",
  after_end: "mail",
};

export const ACTION_ICON: Record<WorkflowAction, IconName> = {
  email_attendees: "users",
  email_hosts: "user",
  email_address: "mail",
};

export function isTimed(trigger: WorkflowTrigger): boolean {
  return trigger === "before_start" || trigger === "after_end";
}

/** 1440 → { value: 1, unit: "days" }; 90 → { value: 90, unit: "minutes" }. */
export function splitOffset(minutes: number): { value: number; unit: OffsetUnit } {
  if (minutes > 0 && minutes % 1440 === 0) return { value: minutes / 1440, unit: "days" };
  if (minutes > 0 && minutes % 60 === 0) return { value: minutes / 60, unit: "hours" };
  return { value: minutes, unit: "minutes" };
}

export function formatOffset(t: TFunction, minutes: number): string {
  const { value, unit } = splitOffset(minutes);
  return plural(t, `workflows.unit.${unit}`, value);
}

/** Compact figure for list rows: "24 h", "30 min", "2 d". */
export function shortOffset(t: TFunction, minutes: number): string {
  const { value, unit } = splitOffset(minutes);
  return t(`workflows.unitShort.${unit}`, { count: value });
}

/** "1 hour before start", "When a booking is cancelled". */
export function describeTrigger(
  t: TFunction,
  trigger: WorkflowTrigger,
  offsetMinutes: number,
): string {
  if (trigger === "before_start") {
    return offsetMinutes === 0
      ? t("workflows.when.atStart")
      : t("workflows.when.before", { offset: formatOffset(t, offsetMinutes) });
  }
  if (trigger === "after_end") {
    return offsetMinutes === 0
      ? t("workflows.when.atEnd")
      : t("workflows.when.after", { offset: formatOffset(t, offsetMinutes) });
  }
  return t(`workflows.when.${trigger}`);
}

export function describeAction(
  t: TFunction,
  action: WorkflowAction,
  emailTo: string | null,
): string {
  if (action === "email_address")
    return emailTo
      ? t("workflows.do.emailAddressTo", { email: emailTo })
      : t("workflows.do.email_address");
  return t(`workflows.do.${action}`);
}

/** Sort key inside a trigger group: reminders furthest from the meeting first. */
export function offsetOrder(w: Pick<Workflow, "trigger" | "offsetMinutes">): number {
  return w.trigger === "before_start" ? -w.offsetMinutes : w.offsetMinutes;
}

/** A full update body from a stored workflow, for partial changes such as toggling. */
export function toInput(w: Workflow, patch: Partial<WorkflowInput> = {}): WorkflowInput {
  return {
    name: w.name,
    trigger: w.trigger,
    offsetMinutes: w.offsetMinutes,
    action: w.action,
    emailTo: w.action === "email_address" ? w.emailTo : null,
    subject: w.subject,
    body: w.body,
    active: w.active,
    eventTypeIds: [...w.eventTypeIds],
    ...patch,
  };
}
