import type { AuthConfig, Me } from "@marscal/contracts";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Navigate, useLocation } from "react-router";
import { ApiError, api, TWO_FACTOR_REQUIRED_EVENT } from "./api";

interface Session {
  me: Me | null | undefined; // undefined while loading, null when signed out
  config: AuthConfig | undefined;
  /** True when the sign in options could not be loaded; `reloadConfig` tries again. */
  configError: boolean;
  reloadConfig: () => void;
  refresh: () => Promise<void>;
}

/**
 * On an origin shared by many organisations the sign in options and the booking
 * namespace depend on the address: a public link starts with a name, and the sign
 * in page carries the organisation. App pages belong to the signed-in user.
 */
function configScope(pathname: string, search: string): { organisation?: string; path?: string } {
  if (pathname === "/login") {
    const organisation = new URLSearchParams(search).get("organisation") ?? undefined;
    return organisation ? { organisation } : {};
  }
  if (["/", "/app", "/oauth/authorize"].includes(pathname) || pathname.startsWith("/app/"))
    return {};
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] === "embed") parts.shift();
  const root = parts.slice(0, parts[0] === "booking" ? 2 : 1);
  return root.length ? { path: `/${root.join("/")}` } : {};
}

const SessionContext = createContext<Session>({
  me: undefined,
  config: undefined,
  configError: false,
  reloadConfig: () => {},
  refresh: async () => {},
});

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [loaded, setLoaded] = useState<{ key: string; config: AuthConfig }>();
  const { pathname, search } = useLocation();
  const key = JSON.stringify(configScope(pathname, search));
  const keyRef = useRef(key);
  keyRef.current = key;
  // Options read for another organisation never apply here, not even for one render.
  const config =
    loaded && (!loaded.config.shared || loaded.key === key) ? loaded.config : undefined;
  const [configError, setConfigError] = useState(false);

  const loadConfig = useCallback(async () => {
    const key = keyRef.current;
    const config = await api.authConfig(JSON.parse(key));
    if (key === keyRef.current) setLoaded({ key, config });
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await api.me();
      setMe(next);
      // The organisation address may have changed (company settings), so the
      // public routes reread it. A failure keeps the previous options.
      await loadConfig().catch(() => {});
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setMe(null);
      else throw err;
    }
  }, [loadConfig]);

  const reloadConfig = useCallback(() => {
    setConfigError(false);
    loadConfig().catch(() => setConfigError(true));
  }, [loadConfig]);

  useEffect(() => {
    void refresh();
    reloadConfig();
  }, [refresh, reloadConfig]);

  // Moving to another organisation's address needs that organisation's options.
  const stale = loaded?.config.shared && loaded.key !== key;
  useEffect(() => {
    if (stale) reloadConfig();
  }, [stale, reloadConfig]);

  // The instance may start requiring two-factor mid session: reload `me` so the
  // shell can send the user to the security settings.
  useEffect(() => {
    const onRequired = () => void refresh().catch(() => {});
    window.addEventListener(TWO_FACTOR_REQUIRED_EVENT, onRequired);
    return () => window.removeEventListener(TWO_FACTOR_REQUIRED_EVENT, onRequired);
  }, [refresh]);

  return (
    <SessionContext.Provider value={{ me, config, configError, reloadConfig, refresh }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): Session {
  return useContext(SessionContext);
}

/** The signed-in user; only call below <RequireAuth>. */
export function useMe(): Me {
  const { me } = useSession();
  if (!me) throw new Error("useMe outside RequireAuth");
  return me;
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const location = useLocation();
  if (me === undefined) return null;
  if (me === null)
    return (
      <Navigate
        to={`/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`}
        replace
      />
    );
  return <>{children}</>;
}

export type Theme = "system" | "light" | "dark";

function readTheme(): Theme {
  try {
    const v = localStorage.getItem("marscal.theme");
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

let currentTheme: Theme = readTheme();
const themeListeners = new Set<() => void>();

export function applyTheme(theme: Theme): void {
  currentTheme = theme;
  if (theme === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", theme);
  try {
    localStorage.setItem("marscal.theme", theme);
  } catch {
    // Private windows may block storage; the theme still applies for this visit.
  }
  for (const listener of themeListeners) listener();
}

function subscribeTheme(listener: () => void) {
  themeListeners.add(listener);
  return () => themeListeners.delete(listener);
}

/**
 * The chosen theme (System, Light or Dark) and a setter. Every caller shares
 * one value, so the account menu and the command menu stay in sync.
 */
export function useTheme(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore(
    subscribeTheme,
    () => currentTheme,
    () => currentTheme,
  );
  return [theme, applyTheme];
}

/** Whether the page currently renders dark, resolving System from the OS setting. */
export function isDarkTheme(theme: Theme): boolean {
  if (theme !== "system") return theme === "dark";
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

applyTheme(currentTheme);
