import { type RefObject, useEffect, useRef } from "react";

const layers: { close: () => void }[] = [];

function onLayerKey(e: globalThis.KeyboardEvent) {
  if (e.key !== "Escape" || layers.length === 0) return;
  const top = layers[layers.length - 1];
  e.stopPropagation();
  e.preventDefault();
  top?.close();
}

/**
 * Registers an overlay (dialog, sheet, popover, inspector) so Escape closes
 * only the top-most one. Use it in any custom overlay.
 */
export function useOverlayLayer(onClose: () => void, active = true) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    if (!active) return;
    const layer = { close: () => ref.current() };
    if (layers.length === 0) document.addEventListener("keydown", onLayerKey, true);
    layers.push(layer);
    return () => {
      const i = layers.indexOf(layer);
      if (i >= 0) layers.splice(i, 1);
      if (layers.length === 0) document.removeEventListener("keydown", onLayerKey, true);
    };
  }, [active]);
}

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * Keeps Tab inside `ref`, focuses `[data-autofocus]` (or the overlay itself)
 * on open and returns focus to the trigger on close. Elements with React's
 * `autoFocus` keep their focus.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active = true) {
  useEffect(() => {
    if (!active) return;
    const el = ref.current;
    if (!el) return;
    const previous = document.activeElement as HTMLElement | null;
    if (!el.contains(document.activeElement)) {
      // Focus the marked field, else the overlay itself: Tab then reaches the first control.
      (el.querySelector<HTMLElement>("[data-autofocus]") ?? el).focus({ preventScroll: true });
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (n) => n.getClientRects().length > 0,
      );
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) {
        e.preventDefault();
        return;
      }
      if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    el.addEventListener("keydown", onKey);
    return () => {
      el.removeEventListener("keydown", onKey);
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, [active, ref]);
}
