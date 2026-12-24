import type { Dispatch, SetStateAction } from "react";

/** What `useLoad` returns, passed from the Admin page to its tabs. */
export interface Loaded<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload: () => Promise<void>;
  setData: Dispatch<SetStateAction<T | undefined>>;
}

/** The instance name for prose: the default identifier reads as the brand name. */
export function instanceLabel(name: string | undefined): string {
  const clean = name?.trim();
  if (!clean || clean.toLowerCase() === "marscal") return "Marscal";
  return clean;
}

/** Case and accent insensitive match for client side filters. */
export function matches(query: string, ...values: (string | null | undefined)[]): boolean {
  const q = fold(query);
  if (!q) return true;
  return values.some((v) => v && fold(v).includes(q));
}

function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}
