import { DateTime, Info } from "luxon";
import { useT } from "../../i18n";
import { IconButton } from "../ui";

/**
 * Month grid, Monday first. `month` is the first day of the month in the
 * display zone. Days are Available (tinted), Today (red dot), Selected (red
 * fill) or Unavailable (plain, disabled). While `loading`, only the day cells
 * shimmer; the header stays put.
 */
export function MonthCalendar({
  month,
  available,
  selected,
  loading,
  canGoPrev,
  onSelect,
  onPrev,
  onNext,
}: {
  month: DateTime;
  available: Set<string>;
  selected: string | null;
  loading: boolean;
  canGoPrev: boolean;
  onSelect: (isoDate: string) => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  const t = useT();
  const today = DateTime.now().setZone(month.zone).toISODate();
  const names = Info.weekdays("short");
  const lead = month.weekday - 1;
  const days = Array.from({ length: month.daysInMonth ?? 30 }, (_, i) => month.plus({ days: i }));
  const localized = month;

  return (
    <div className="pub-cal">
      <div className="pub-cal-head">
        <h2 className="pub-month" aria-live="polite">
          <span className="pub-month-name">{localized.toFormat("LLLL")}</span>{" "}
          <span className="pub-month-year">{localized.toFormat("yyyy")}</span>
        </h2>
        <div className="pub-cal-nav">
          <IconButton
            icon="chevronLeft"
            label={t("public.cal.prev")}
            onClick={onPrev}
            disabled={!canGoPrev}
          />
          <IconButton icon="chevronRight" label={t("public.cal.next")} onClick={onNext} />
        </div>
      </div>
      <div className={`pub-cal-grid${loading ? " loading" : ""}`} aria-busy={loading || undefined}>
        {loading && (
          <span className="sr-only" role="status">
            {t("state.loading")}
          </span>
        )}
        {names.map((n) => (
          <div key={n} className="pub-dow" aria-hidden="true">
            {n.replace(".", "")}
          </div>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed leading blanks
          <span key={`blank-${i}`} aria-hidden="true" />
        ))}
        {days.map((d) => {
          const iso = d.toISODate() ?? "";
          const isAvailable = !loading && available.has(iso);
          const isToday = iso === today;
          const isSelected = !loading && iso === selected;
          const classes = [
            "pub-day",
            isAvailable && "available",
            isToday && "today",
            isSelected && "selected",
          ]
            .filter(Boolean)
            .join(" ");
          const label = d.toLocaleString(DateTime.DATE_HUGE);
          return (
            <button
              key={iso}
              type="button"
              className={classes}
              disabled={!isAvailable}
              aria-pressed={isSelected}
              aria-current={isToday ? "date" : undefined}
              aria-label={isToday ? t("public.cal.todayLabel", { date: label }) : label}
              onClick={() => onSelect(iso)}
            >
              <span className="pub-day-num">{d.day}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
