import { type ReactNode, useEffect } from "react";
import { useT } from "../../i18n";
import { Icon } from "../icons";
import { Button, IconButton } from "./buttons";
import { useShortcut } from "./keyboard";
import { type MenuItem, OverflowMenu } from "./menus";

/** Warns before closing or reloading the tab while there are unsaved changes. */
export function useUnsavedWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);
}

/** Runs onSave, or submits the form with `formId`. */
function triggerSave(onSave?: () => void, formId?: string) {
  if (onSave) onSave();
  else if (formId) (document.getElementById(formId) as HTMLFormElement | null)?.requestSubmit();
}

/**
 * The floating save pill for settings forms and the schedule editor. It
 * appears only while there are unsaved changes (or while saving), offers
 * Discard and Save, saves on ⌘S / Ctrl S and warns before leaving the tab.
 */
export function SaveCapsule({
  dirty,
  saving,
  onSave,
  onDiscard,
  formId,
  saveLabel,
  message,
  error,
  warnOnLeave = true,
}: {
  dirty: boolean;
  saving?: boolean;
  onSave?: () => void;
  onDiscard?: () => void;
  /** Submit this form instead of calling onSave (keeps native validation). */
  formId?: string;
  saveLabel?: string;
  /** Replaces "Unsaved changes", e.g. a validation hint. */
  message?: ReactNode;
  /** Shows the message in the error colour (the save failed). */
  error?: boolean;
  warnOnLeave?: boolean;
}) {
  const t = useT();
  useUnsavedWarning(warnOnLeave && dirty);
  useShortcut(
    { key: "s", mod: true },
    (e) => {
      e.preventDefault();
      if (!saving) triggerSave(onSave, formId);
    },
    dirty,
  );
  if (!dirty && !saving) return null;
  return (
    <section className="save-capsule" aria-label={t("state.unsaved")}>
      <span className={`state${error ? " error" : ""}`} aria-live="polite">
        {!error && <span className="dot" />}
        {message ?? (saving ? t("action.saving") : t("state.unsaved"))}
      </span>
      {onDiscard && (
        <>
          <button
            type="button"
            className="btn ghost discard-full"
            onClick={onDiscard}
            disabled={saving}
          >
            {t("action.discard")}
          </button>
          {/* Phones: the same action as an icon, so Save always fits. */}
          <button
            type="button"
            className="btn ghost icon discard-icon"
            onClick={onDiscard}
            disabled={saving}
            aria-label={t("action.discard")}
            title={t("action.discard")}
          >
            <Icon name="undo" size={16} />
          </button>
        </>
      )}
      <button
        type={formId && !onSave ? "submit" : "button"}
        form={formId && !onSave ? formId : undefined}
        className="btn primary"
        disabled={saving}
        aria-busy={saving || undefined}
        onClick={formId && !onSave ? undefined : () => triggerSave(onSave)}
      >
        {saving ? t("action.saving") : (saveLabel ?? t("action.save"))}
      </button>
    </section>
  );
}

export type SaveState = "new" | "saved" | "dirty" | "saving" | "error";

/**
 * Save state and actions of a document editor (event type, routing form),
 * rendered in the top bar through <PageChrome actions={<CommandBar ... />} />.
 */
export function CommandBar({
  state,
  onSave,
  onDiscard,
  formId,
  saveLabel,
  saveDisabled,
  message,
  children,
  menu,
  menuLabel,
}: {
  state: SaveState;
  onSave?: () => void;
  onDiscard?: () => void;
  formId?: string;
  /** Defaults to Save (Create for `new` is up to the caller). */
  saveLabel?: string;
  saveDisabled?: boolean;
  /** Replaces the state text. */
  message?: ReactNode;
  /** Extra actions before Save, e.g. a Preview button. */
  children?: ReactNode;
  /** Overflow menu items (Duplicate, Delete). */
  menu?: MenuItem[];
  menuLabel?: string;
}) {
  const t = useT();
  const dirty = state === "dirty" || state === "new" || state === "error";
  useUnsavedWarning(state === "dirty");
  useShortcut(
    { key: "s", mod: true },
    (e) => {
      e.preventDefault();
      if (!saveDisabled) triggerSave(onSave, formId);
    },
    dirty,
  );
  const text =
    message ??
    (state === "new"
      ? t("state.notCreated")
      : state === "saving"
        ? t("action.saving")
        : state === "saved"
          ? t("state.allSaved")
          : state === "error"
            ? t("state.saveFailed")
            : t("state.unsaved"));
  return (
    <div className="command-bar">
      <span
        className={`save-state${state === "dirty" ? " dirty" : ""}${state === "error" ? " error" : ""}`}
        aria-live="polite"
        title={typeof text === "string" ? text : undefined}
      >
        {state === "saved" ? (
          <Icon name="check" size={14} />
        ) : (
          <span className={`dot${state === "error" ? " danger" : ""}`} />
        )}
        <span className="save-label">{text}</span>
      </span>
      {onDiscard && (state === "dirty" || state === "error") && (
        <>
          <Button variant="ghost" className="discard-full" onClick={onDiscard}>
            {t("action.discard")}
          </Button>
          {/* Phones: the same action as an icon, so the row keeps its buttons. */}
          <IconButton
            icon="undo"
            className="discard-icon"
            label={t("action.discard")}
            onClick={onDiscard}
          />
        </>
      )}
      {children}
      <Button
        variant="primary"
        type={formId && !onSave ? "submit" : "button"}
        form={formId && !onSave ? formId : undefined}
        onClick={formId && !onSave ? undefined : () => triggerSave(onSave)}
        loading={state === "saving"}
        disabled={saveDisabled || state === "saved"}
      >
        {state === "saving" ? t("action.saving") : (saveLabel ?? t("action.save"))}
      </Button>
      {menu && menu.length > 0 && (
        <OverflowMenu items={menu} label={menuLabel ?? t("action.more")} size="md" />
      )}
    </div>
  );
}

/**
 * Older sticky save bar at the bottom of an editor. New code uses
 * <CommandBar> (document editors) or <SaveCapsule> (settings forms).
 */
export function SaveBar({
  dirty,
  isNew,
  children,
}: {
  dirty: boolean;
  isNew?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const unsaved = dirty || isNew;
  return (
    <div className="mc-savebar">
      <span className={`status${unsaved ? " dirty" : ""}`} aria-live="polite">
        <span className="status-dot" />
        {isNew ? t("state.notCreated") : dirty ? t("state.unsaved") : t("state.allSaved")}
      </span>
      <div className="actions">{children}</div>
    </div>
  );
}
