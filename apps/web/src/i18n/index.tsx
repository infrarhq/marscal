import { DateTime, Settings } from "luxon";
import { useCallback } from "react";

/**
 * The interface texts, in English. Each `en/<area>.ts` exports a flat object of
 * keys like "events.title" and is discovered automatically, so adding an area
 * never touches this file.
 */
type Dict = Record<string, string>;
const modules = import.meta.glob<{ default: Dict }>("./en/*.ts", { eager: true });
const strings: Dict = Object.assign({}, ...Object.values(modules).map((m) => m.default));

// Dates read in English whatever the browser's language.
Settings.defaultLocale = "en";

export type TFunction = (key: string, vars?: Record<string, string | number>) => string;

export const translate: TFunction = (key, vars) => {
  const template = strings[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (m, name: string) =>
    name in vars ? String(vars[name]) : m,
  );
};

export const useT = (): TFunction => translate;

/** Luxon DateTime in a zone. */
export function useDateTime() {
  return useCallback((iso: string | number | Date, zone: string) => {
    const dt =
      typeof iso === "string"
        ? DateTime.fromISO(iso)
        : typeof iso === "number"
          ? DateTime.fromMillis(iso)
          : DateTime.fromJSDate(iso);
    return dt.setZone(zone);
  }, []);
}

/** Plural helper: picks `${key}_one` or `${key}_other`. */
export function plural(
  t: TFunction,
  key: string,
  count: number,
  vars: Record<string, string | number> = {},
): string {
  return t(`${key}_${count === 1 ? "one" : "other"}`, { count, ...vars });
}
