import {
  type ButtonHTMLAttributes,
  type Ref,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useT } from "../../i18n";
import { Icon, type IconName } from "../icons";
import { useToast } from "./toasts";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "destructive";
export type ButtonSize = "sm" | "md" | "lg";

/**
 * Class names for a button look, for links and other elements:
 * `<Link className={buttonClass({ variant: "primary" })} to="...">`.
 * primary is ink, secondary paper, ghost bare, danger a quiet error tint,
 * destructive the solid error/700 final confirm.
 */
export function buttonClass({
  variant = "secondary",
  size = "md",
  block,
  iconOnly,
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
  iconOnly?: boolean;
  className?: string;
} = {}): string {
  return [
    "btn",
    variant !== "secondary" && variant,
    size !== "md" && size,
    block && "block",
    iconOnly && "icon",
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Leading icon. While `loading`, a spinner takes its place. */
  icon?: IconName;
  /** Trailing icon (chevron, external). */
  iconEnd?: IconName;
  /** Shows a spinner, sets aria-busy and blocks clicks; keep the label (e.g. "Saving"). */
  loading?: boolean;
  block?: boolean;
  type?: "button" | "submit" | "reset";
  ref?: Ref<HTMLButtonElement>;
};

/** <Button variant="primary" icon="plus">New event type</Button> */
export function Button({
  variant = "secondary",
  size = "md",
  icon,
  iconEnd,
  loading,
  block,
  type = "button",
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  const iconSize = size === "sm" ? 14 : 16;
  return (
    <button
      type={type}
      className={buttonClass({ variant, size, block, className })}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? (
        <span className="spinner" aria-hidden="true" />
      ) : (
        icon && <Icon name={icon} size={iconSize} />
      )}
      {children}
      {iconEnd && <Icon name={iconEnd} size={iconSize} />}
    </button>
  );
}

/**
 * Square icon-only button. `label` is required: it becomes the accessible
 * name and the tooltip.
 */
export function IconButton({
  icon,
  label,
  variant = "ghost",
  size = "md",
  className,
  type = "button",
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "children"> & {
  icon: IconName;
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  type?: "button" | "submit";
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      type={type}
      className={buttonClass({ variant, size, iconOnly: true, className })}
      aria-label={label}
      title={label}
      {...rest}
    >
      <Icon name={icon} size={size === "sm" ? 14 : 16} />
    </button>
  );
}

/** Copies text and shows an inline check for 1.5 seconds; toasts only on failure. */
export function useCopy(): [boolean, (text: string) => Promise<boolean>] {
  const t = useT();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1500);
        return true;
      } catch {
        toast(t("action.copyFailed"), "danger");
        return false;
      }
    },
    [t, toast],
  );
  return [copied, copy];
}

/**
 * Copy to clipboard with an inline "Copied" check for 1.5 s. `className`
 * keeps older call sites working; new code passes `variant` and `size`.
 */
export function CopyButton({
  text,
  label,
  className,
  variant = "secondary",
  size = "sm",
  iconOnly,
}: {
  text: string;
  label?: string;
  className?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Icon only: the label becomes the tooltip and accessible name. */
  iconOnly?: boolean;
}) {
  const t = useT();
  const [copied, copy] = useCopy();
  const name = label ?? t("action.copy");
  return (
    <button
      type="button"
      className={className ?? buttonClass({ variant, size, iconOnly })}
      onClick={() => void copy(text)}
      aria-label={iconOnly ? (copied ? t("action.copied") : name) : undefined}
      title={iconOnly ? name : undefined}
    >
      <Icon name={copied ? "check" : "copy"} size={14} />
      {!iconOnly && (copied ? t("action.copied") : name)}
      {iconOnly && (
        <span className="sr-only" aria-live="polite">
          {copied ? t("action.copied") : ""}
        </span>
      )}
    </button>
  );
}
