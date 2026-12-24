import { DateTime } from "luxon";
import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import { timeFormat } from "../../lib/time";
import { useMe } from "../../session";
import type { ScheduleForm } from "./scheduleForm";
import { formatHours, overrideOn, rangesMinutes, rangesOn } from "./schedulePreview";
import { rangesIssue, useRangesLabel } from "./time";

const LANE_HEIGHT = 144;

/** Axis label: "08" on the 24 hour clock, "8a" or "12p" on the 12 hour clock. */
function hourMark(h: number, hour12: boolean): string {
  if (!hour12) return String(h % 24 === 0 && h > 0 ? 24 : h).padStart(2, "0");
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}${h % 24 < 12 ? "a" : "p"}`;
}

/** Re-renders every minute so the now marker moves. */
function useNow(): DateTime {
  const [now, setNow] = useState(() => DateTime.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(DateTime.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * This week as seven lanes, read only: the weekly hours with this week's
 * overrides applied, the now marker and the week total. Updates as you edit.
 */
export function WeekGlance({ form }: { form: ScheduleForm }) {
  const t = useT();
  const me = useMe();
  const rangesLabel = useRangesLabel();
  const now = useNow();
  const zone = form.timezone || me.timezone;
  const local = now.setZone(zone);
  const monday = local.startOf("week");
  const week = Array.from({ length: 7 }, (_, i) => {
    const date = monday.plus({ days: i });
    const ranges = rangesOn(form, date);
    const valid = !rangesIssue(ranges);
    return {
      date,
      ranges: valid ? ranges : [],
      override: Boolean(overrideOn(form.overrides, date)),
      today: date.hasSame(local, "day"),
    };
  });

  // Hours shown: 08 to 20 at least, widened to fit every range, on even hours.
  let from = 8;
  let to = 20;
  for (const d of week)
    for (const r of d.ranges) {
      from = Math.min(from, Math.floor(r.startMinute / 120) * 2);
      to = Math.max(to, Math.ceil(r.endMinute / 120) * 2);
    }
  const span = (to - from) * 60;
  const y = (m: number) => ((m - from * 60) / span) * LANE_HEIGHT;
  const marks: number[] = [];
  for (let h = from; h <= to; h += span > 16 * 60 ? 4 : 2) marks.push(h);

  const nowMinute = local.hour * 60 + local.minute;
  const showNow = nowMinute >= from * 60 && nowMinute <= to * 60;
  const total = week.reduce((sum, d) => sum + rangesMinutes(d.ranges), 0);
  const anyOverride = week.some((d) => d.override);
  const hour12 = me.timeFormat === 12;

  return (
    <section className="card av-side-card" aria-labelledby="av-glance-title">
      <div className="av-side-head">
        <h3 id="av-glance-title">{t("availability.glance.title")}</h3>
        <span className="muted xsmall truncate">{zone.replaceAll("_", " ")}</span>
      </div>
      <div className={`av-glance${hour12 ? " h12" : ""}`} aria-hidden="true">
        <div className="av-glance-dows">
          <span />
          {week.map((d) => (
            <span key={d.date.toISODate()} className={d.today ? "today" : undefined}>
              {d.date.toFormat("ccc")}
            </span>
          ))}
        </div>
        <div className="av-glance-body" style={{ height: LANE_HEIGHT }}>
          <div className="av-glance-hours">
            {marks.map((h) => (
              <span key={h} style={{ top: y(h * 60) }}>
                {hourMark(h, hour12)}
              </span>
            ))}
          </div>
          <div className="av-glance-lanes">
            {marks.map((h) => (
              <span key={h} className="av-glance-line" style={{ top: y(h * 60) }} />
            ))}
            {week.map((d) => (
              <div
                key={d.date.toISODate()}
                className={`av-glance-lane${d.today ? " today" : ""}${d.override ? " override" : ""}`}
              >
                {d.ranges.map((r) => (
                  <span
                    key={r.startMinute}
                    className="av-glance-block"
                    style={{
                      top: y(r.startMinute),
                      height: Math.max(2, y(r.endMinute) - y(r.startMinute)),
                    }}
                  />
                ))}
                {d.today && showNow && (
                  <span className="av-glance-now" style={{ top: y(nowMinute) }} />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      <ul className="sr-only">
        {week.map((d) => (
          <li key={d.date.toISODate()}>
            {d.date.toFormat("cccc d LLLL")}:{" "}
            {d.ranges.length ? rangesLabel(d.ranges) : t("availability.day.unavailable")}
          </li>
        ))}
      </ul>
      <div className="av-glance-legend">
        <span className="key">
          <span className="swatch" aria-hidden="true" />
          {t("availability.glance.available")}
        </span>
        {anyOverride && (
          <span className="key">
            <span className="swatch override" aria-hidden="true" />
            {t("availability.glance.override")}
          </span>
        )}
        {showNow && (
          <span className="key">
            <span className="swatch now" aria-hidden="true" />
            {t("availability.glance.now")}
          </span>
        )}
        <span className="total" title={t("availability.glance.totalHint")}>
          <span className="figure">{formatHours(total)}</span>{" "}
          <span className="muted">{t("availability.hoursUnit")}</span>
          <span className="sr-only"> {t("availability.glance.totalHint")}</span>
        </span>
      </div>
      {total === 0 && <p className="av-side-empty">{t("availability.glance.none")}</p>}
      {zone !== me.timezone && (
        <p className="av-side-note">
          {t("availability.glance.zoneNote", {
            zone: zone.replaceAll("_", " "),
            time: local.toFormat(timeFormat(hour12)),
            mine: me.timezone.replaceAll("_", " "),
          })}
        </p>
      )}
    </section>
  );
}
