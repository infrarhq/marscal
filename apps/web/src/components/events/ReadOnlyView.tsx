import type { Schedule, TeamMember } from "@marscal/contracts";
import type { ReactNode } from "react";
import { type TFunction, useT } from "../../i18n";
import { formatDuration } from "../../lib/time";
import { QUESTION_ICONS } from "../forms/QuestionBuilder";
import { Icon } from "../icons";
import { Avatar, KeyValue } from "../ui";
import {
  type EditorTab,
  type EventForm,
  eventColorKey,
  eventColorVars,
  hostImage,
  hostNamer,
  minutesOf,
} from "./eventForm";

function lengths(t: TFunction, form: EventForm): string {
  const all = [...new Set([form.durationMinutes, ...form.durationOptions])].sort((a, b) => a - b);
  const items = all.map((d) => formatDuration(t, d));
  if (items.length <= 1) return items.join("");
  return t("events.list.or", {
    items: items.slice(0, -1).join(", "),
    last: items[items.length - 1] ?? "",
  });
}

function span(t: TFunction, minutes: number | null): string {
  if (minutes === null) return t("events.readonly.none");
  return minutes === 0 ? t("events.limits.none") : formatDuration(t, minutes);
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="ev-block">
      <div className="ev-block-head">
        <h3>{title}</h3>
      </div>
      {children}
    </section>
  );
}

/**
 * A section of the event type as text, for team members who can view but not
 * change it: definition lists instead of disabled inputs.
 */
export function ReadOnlySection({
  tab,
  form,
  prefix,
  team,
  schedules,
  members,
  savedNames,
}: {
  tab: EditorTab;
  form: EventForm;
  prefix: string;
  team: boolean;
  schedules: Schedule[] | undefined;
  members: TeamMember[] | undefined;
  /** Host names from the saved event, for hosts who have left the team. */
  savedNames?: ReadonlyMap<string, string>;
}) {
  const t = useT();
  const none = <span className="muted">{t("events.readonly.none")}</span>;
  const onOff = (on: boolean) => (on ? t("events.readonly.on") : t("events.readonly.off"));

  if (tab === "basics") {
    const location =
      form.locationKind === "link"
        ? form.locationUrl
        : form.locationKind === "in_person"
          ? form.locationAddress
          : "";
    return (
      <div className="ev-blocks ev-readonly-view">
        <Group title={t("events.tab.basics")}>
          <KeyValue
            items={[
              { label: t("events.field.title"), value: form.title || none },
              {
                label: t("events.field.slug"),
                value: (
                  <span className="mono">{`${window.location.host}${prefix}${form.slug}`}</span>
                ),
              },
              { label: t("events.field.description"), value: form.description.trim() || none },
              {
                label: t("events.field.color"),
                value: (
                  <span className="ev-ro-color">
                    <span
                      className="ev-ro-swatch"
                      style={eventColorVars(form.color)}
                      aria-hidden="true"
                    />
                    {t(`events.color.${eventColorKey(form.color)}`)}
                  </span>
                ),
              },
              { label: t("events.duration.title"), value: lengths(t, form) },
              {
                label: t("events.location.title"),
                value: (
                  <>
                    {t(`events.location.${form.locationKind}`)}
                    {location && <span className="muted">{` · ${location}`}</span>}
                  </>
                ),
              },
            ]}
          />
        </Group>
      </div>
    );
  }

  if (tab === "limits") {
    const schedule = form.scheduleId
      ? schedules?.find((s) => s.id === form.scheduleId)
      : schedules?.find((s) => s.isDefault);
    return (
      <div className="ev-blocks ev-readonly-view">
        <Group title={t("events.limits.availabilityTitle")}>
          <KeyValue
            items={[
              {
                label: t("events.limits.schedule"),
                value: team
                  ? t("events.limits.scheduleTeamValue")
                  : schedule
                    ? schedule.name
                    : t("events.limits.defaultSchedule"),
              },
              {
                label: t("events.limits.notice"),
                value: span(t, minutesOf(form.noticeValue, form.noticeUnit)),
              },
              {
                label: t("events.limits.window"),
                value: form.windowUnlimited
                  ? t("events.limits.windowUnlimited")
                  : t("events.readonly.daysAhead", { count: Number(form.windowDays) }),
              },
            ]}
          />
        </Group>
        <Group title={t("events.limits.spacingTitle")}>
          <KeyValue
            items={[
              { label: t("events.limits.bufferBefore"), value: span(t, form.bufferBefore) },
              { label: t("events.limits.bufferAfter"), value: span(t, form.bufferAfter) },
              {
                label: t("events.limits.interval"),
                value: t("events.readonly.everyMinutes", {
                  duration: formatDuration(t, form.slotInterval ?? form.durationMinutes),
                }),
              },
            ]}
          />
        </Group>
        <Group title={t("events.limits.policyTitle")}>
          <KeyValue
            items={[
              {
                label: t("events.limits.perDay"),
                value: form.maxPerDay.trim() || t("events.limits.noLimit"),
              },
              {
                label: t("events.limits.perWeek"),
                value: form.maxPerWeek.trim() || t("events.limits.noLimit"),
              },
              {
                label: t("events.limits.cancel"),
                value: span(t, minutesOf(form.cancelValue, form.cancelUnit)),
              },
            ]}
          />
        </Group>
      </div>
    );
  }

  if (tab === "form") {
    return (
      <div className="ev-blocks ev-readonly-view">
        <Group title={t("events.form.yours")}>
          {form.questions.length === 0 ? (
            <p className="small muted">{t("events.readonly.noQuestions")}</p>
          ) : (
            <ul className="ev-ro-list">
              {form.questions.map((q) => (
                <li key={q.id}>
                  <span className="icon-tile">
                    <Icon name={QUESTION_ICONS[q.type]} size={16} />
                  </span>
                  <span className="ev-ro-text">
                    <span className="strong">{q.label}</span>
                    <span className="muted xsmall">
                      {t(`questions.type.${q.type}`)}
                      {" · "}
                      {q.required ? t("events.readonly.required") : t("events.readonly.optional")}
                      {q.options && q.options.length > 0 && ` · ${q.options.join(", ")}`}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Group>
      </div>
    );
  }

  if (tab === "advanced") {
    const format = form.seatsEnabled ? "seats" : "single";
    const items: { label: ReactNode; value: ReactNode }[] = [
      { label: t("events.advanced.confirmation"), value: onOff(form.requiresConfirmation) },
      { label: t("events.advanced.formatTitle"), value: t(`events.advanced.format.${format}`) },
    ];
    if (format === "seats")
      items.push(
        {
          label: t("events.advanced.seatsCount"),
          value: t("events.badge.seats", { count: Number(form.seats) }),
        },
        { label: t("events.advanced.showAttendees"), value: onOff(form.seatsShowAttendees) },
      );
    else
      items.push({
        label: t("events.advanced.guestsAdd"),
        value: onOff(form.guestsCanAddAttendees),
      });
    items.push({
      label: t("events.advanced.format.recurring"),
      value: form.recurringEnabled
        ? t(`events.advanced.recurSentence.${form.recurInterval}`, {
            count: Number(form.recurMax),
          })
        : t("events.readonly.off"),
    });
    items.push(
      {
        label: t("events.advanced.lockTz"),
        value: form.lockTimezone
          ? form.lockedTimezone.replaceAll("_", " ")
          : t("events.readonly.off"),
      },
      {
        label: t("events.advanced.redirect"),
        value:
          form.redirectEnabled && form.redirectUrl ? (
            <span className="mono">{form.redirectUrl}</span>
          ) : (
            t("events.readonly.off")
          ),
      },
    );
    return (
      <div className="ev-blocks ev-readonly-view">
        <Group title={t("events.tab.advanced")}>
          <KeyValue items={items} />
        </Group>
      </div>
    );
  }

  // Hosts
  const rr = form.schedulingType === "round_robin";
  const name = hostNamer(members, savedNames, t("events.hosts.formerMember"));
  return (
    <div className="ev-blocks ev-readonly-view">
      <Group title={t("events.hosts.assignment")}>
        <p className="strong">{t(`events.hosts.${form.schedulingType}`)}</p>
        <p className="small muted ev-ro-note">{t(`events.hosts.${form.schedulingType}Hint`)}</p>
      </Group>
      <Group title={t("events.hosts.title")}>
        <ul className="ev-ro-list">
          {form.hosts.map((h) => (
            <li key={h.userId}>
              <Avatar name={name(h.userId)} image={hostImage(members, h.userId)} size="md" />
              <span className="ev-ro-text">
                <span className="strong">{name(h.userId)}</span>
                <span className="muted xsmall">
                  {!rr
                    ? t("events.hosts.attends")
                    : h.role === "fixed"
                      ? t("events.hosts.fixed")
                      : t("events.readonly.hostLine", {
                          role: t("events.hosts.pooled"),
                          priority: t(`events.hosts.priority${h.priority ?? 2}`).toLowerCase(),
                          weight: h.weight ?? 1,
                        })}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </Group>
    </div>
  );
}
