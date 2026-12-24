import { createContext, type ReactNode, useCallback, useContext, useState } from "react";
import { useT } from "../../i18n";
import { Icon } from "../icons";

export type ToastTone = "default" | "success" | "danger";
export interface ToastOptions {
  /** One text action such as View. Never Undo for anything that notifies guests. */
  action?: { label: string; onClick: () => void };
  /** Milliseconds; errors stay until closed unless set. */
  duration?: number;
}
interface ToastItem extends ToastOptions {
  id: number;
  message: string;
  tone: ToastTone;
}
type ToastFn = (message: string, tone?: ToastTone, options?: ToastOptions) => void;
const ToastContext = createContext<ToastFn>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const dismiss = useCallback(
    (id: number) => setToasts((all) => all.filter((x) => x.id !== id)),
    [],
  );
  const push = useCallback<ToastFn>(
    (message, tone = "default", options = {}) => {
      const id = Date.now() + Math.random();
      setToasts((all) => [...all.slice(-2), { id, message, tone, ...options }]);
      const duration = options.duration ?? (tone === "danger" ? undefined : 3600);
      if (duration !== undefined) setTimeout(() => dismiss(id), duration);
    },
    [dismiss],
  );
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((item) => (
          <div
            key={item.id}
            className={`toast ${item.tone}`}
            role={item.tone === "danger" ? "alert" : "status"}
          >
            {item.tone === "success" && <Icon name="check" />}
            {item.tone === "danger" && <Icon name="alertCircle" />}
            <span className="msg">{item.message}</span>
            {item.action && (
              <button
                type="button"
                className="toast-action"
                onClick={() => {
                  item.action?.onClick();
                  dismiss(item.id);
                }}
              >
                {item.action.label}
              </button>
            )}
            {item.tone === "danger" && (
              <button
                type="button"
                className="toast-close"
                aria-label={t("action.dismiss")}
                onClick={() => dismiss(item.id)}
              >
                <Icon name="x" size={14} />
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** `toast("Saved")`, `toast(message, "danger")`, `toast("Link copied", "success", { action })`. */
export function useToast() {
  return useContext(ToastContext);
}
