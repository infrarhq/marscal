import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { plural, type TFunction, translate } from "../i18n";
import { useSession } from "../session";
import {
  type FeedbackConfig,
  type FeedbackLabels,
  mount,
  WIDGET_LABELS,
} from "../vendor/infrar-feedback/infrar-feedback.js";

/**
 * The widget's words, from the `feedback.*` texts. A string they do not know yet keeps the
 * widget's own.
 */
function feedbackLabels(): FeedbackLabels {
  const t: TFunction = (key, vars) => translate(`feedback.${key}`, vars);
  const labels: FeedbackLabels = {};
  for (const [key, value] of Object.entries(WIDGET_LABELS)) {
    if (typeof value !== "string") continue;
    const text = t(key);
    labels[key] = text === `feedback.${key}` ? value : text;
  }
  return {
    ...labels,
    impactLevels: [0, 1, 2, 3, 4].map((i) => t(`impact${i}`)),
    screenshotCount: (count: number) => plural(t, "screenshotCount", count),
    spotCount: (count: number) => plural(t, "spotCount", count),
    required: (field: string) => t("required", { field }),
    tooLong: (field: string, max: number) => t("tooLong", { field, max }),
    minutesAgo: (count: number) => t("minutesAgo", { count }),
    hoursAgo: (count: number) => t("hoursAgo", { count }),
    errorRateLimited: (minutes?: number) =>
      minutes ? plural(t, "errorRateLimited", minutes) : t("errorRateLimitedLater"),
    sentTestLogs: (logs: Array<{ service: string; lines: number; truncated?: boolean }>) =>
      t("sentTestLogs", {
        list: logs
          .map(
            (s) =>
              plural(t, "sentTestLogsItem", s.lines, { service: s.service }) +
              (s.truncated ? t("sentTestLogsCut") : ""),
          )
          .join(", "),
      }),
    noteLine: (screenshot: number, spot: number, note: string) =>
      t("noteLine", { screenshot, spot, note }),
  };
}

function feedbackConfig(): FeedbackConfig {
  const commit = import.meta.env.VITE_MARSCAL_COMMIT as string | undefined;
  return {
    // Server mode: the API's relay adds the namespace's secret key and who is signed in.
    endpoint: "/api/feedback",
    screenshots: true,
    diagnostics: true,
    labels: feedbackLabels(),
    ...(commit ? { commit } : {}),
  };
}

/**
 * Infrar's Feedback module: one floating Feedback entry on every page of the app, mounted once
 * on document.body as soon as the server says it can forward reports. Without a key there is
 * nobody to send them to, so there is no button. Booking pages embedded in other
 * websites (`/embed/...`) do not get it: the floating button belongs to the host's page there.
 * Colours and type come from the `infrar-feedback` tokens in styles.css.
 */
export function FeedbackWidget() {
  const { pathname } = useLocation();
  const { config } = useSession();
  // The options reload when the address changes organisation: keep the last answer meanwhile.
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (config) setEnabled(config.feedback);
  }, [config]);
  const embedded = pathname === "/embed" || pathname.startsWith("/embed/");

  useEffect(() => {
    if (embedded || !enabled) return;
    const mounted = mount(document.body, feedbackConfig());
    return () => mounted.destroy();
  }, [embedded, enabled]);

  return null;
}
