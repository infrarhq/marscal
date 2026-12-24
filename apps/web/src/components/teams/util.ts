import type { Me, TeamRole } from "@marscal/contracts";
import { DateTime } from "luxon";
import { useCallback } from "react";
import { ApiError } from "../../api";
import type { TFunction } from "../../i18n";
import { useMe } from "../../session";
import { errorMessage } from "../ui";

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** URL-safe slug from a display name: "Sales Team Italia" → "sales-team-italia". */
export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 63)
    .replace(/-+$/, "");
}

/**
 * Error text for an API failure, with friendlier copy for known error codes.
 * `codes` maps an API error code to an i18n key.
 */
export function apiErrorText(
  t: TFunction,
  err: unknown,
  codes: Record<string, string> = {},
): string {
  if (err instanceof ApiError) {
    const key = codes[err.code];
    if (key) return t(key);
  }
  return errorMessage(err);
}

export function isManagerRole(role: TeamRole | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

/** Teams where the signed-in user is an owner or admin. */
export function useManagedTeams(): Me["teams"] {
  const me = useMe();
  return me.teams.filter((team) => isManagerRole(team.role));
}

/** "3 hours ago", "in 2 days". */
export function useRelative() {
  return useCallback((iso: string) => DateTime.fromISO(iso).toRelative() ?? "", []);
}

/** Random id for client-created items such as routing rules. */
export function newId(prefix = "r"): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replaceAll("-", "").slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${random}`;
}
