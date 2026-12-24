import { type ReactNode, useEffect, useRef } from "react";

/** True on Apple platforms, where shortcuts use ⌘ instead of Ctrl. */
export const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
      navigator.platform ??
      "",
  );

/**
 * Runs `handler` for a key combination anywhere on the page. `mod` means ⌘ on
 * Apple platforms and Ctrl elsewhere. Pass `active: false` to pause it.
 */
export function useShortcut(
  combo: { key: string; mod?: boolean; shift?: boolean },
  handler: (e: globalThis.KeyboardEvent) => void,
  active = true,
) {
  const ref = useRef(handler);
  ref.current = handler;
  const { key, mod, shift } = combo;
  useEffect(() => {
    if (!active) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key.toLowerCase() !== key.toLowerCase()) return;
      const modDown = isMac ? e.metaKey : e.ctrlKey;
      if (Boolean(mod) !== modDown) return;
      if (Boolean(shift) !== e.shiftKey) return;
      ref.current(e);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [key, mod, shift, active]);
}

/** A keyboard key hint: <Kbd>esc</Kbd>, or <Kbd mod>K</Kbd> for ⌘K or Ctrl K. */
export function Kbd({ children, mod }: { children: ReactNode; mod?: boolean }) {
  return (
    <kbd className="kbd">
      {mod && (isMac ? "⌘" : "Ctrl ")}
      {children}
    </kbd>
  );
}
