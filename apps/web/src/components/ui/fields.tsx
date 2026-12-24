import {
  Children,
  cloneElement,
  Fragment,
  type InputHTMLAttributes,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useRef,
} from "react";
import { useT } from "../../i18n";
import { Icon, type IconName } from "../icons";

/** Native elements that a Field names through aria-labelledby. */
const FIELD_CONTROLS = ["input", "select", "textarea", "button"];

/**
 * Label, control, helper and error. Pass `optional` for optional fields
 * (required is the default and carries no marker). `error` replaces the
 * helper and marks a single child control invalid.
 */
export function Field({
  label,
  hint,
  error,
  required,
  optional,
  labelEnd,
  children,
  htmlFor,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** Kept for older call sites; shows a quiet asterisk. */
  required?: boolean;
  optional?: boolean;
  /** Right side of the label row: a counter or a link. */
  labelEnd?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
  className?: string;
}) {
  const t = useT();
  const msgId = useId();
  const labelId = useId();
  let control = children;
  if (isValidElement(children) && Children.count(children) === 1 && children.type !== Fragment) {
    const own = (children as ReactElement<Record<string, unknown>>).props;
    const extra: Record<string, unknown> = {};
    // Name the control by the label text only, so the hint, the error and a
    // counter in `labelEnd` are not read as part of its name. A plain wrapper
    // element (a div around a textarea) cannot be named, so it is skipped and
    // the control inside keeps the label it is nested in.
    const nameable = typeof children.type !== "string" || FIELD_CONTROLS.includes(children.type);
    if (nameable && !own["aria-label"] && !own["aria-labelledby"])
      extra["aria-labelledby"] = labelId;
    if (error) {
      extra["aria-invalid"] = true;
      extra["aria-describedby"] = msgId;
    } else if (hint) {
      extra["aria-describedby"] = msgId;
    }
    control = cloneElement(children as ReactElement<Record<string, unknown>>, extra);
  }
  return (
    <label className={`field${className ? ` ${className}` : ""}`} htmlFor={htmlFor}>
      <span className="field-label">
        <span id={labelId} className={required ? "required" : undefined}>
          {label}
          {optional && " "}
          {optional && <span className="optional">{t("state.optional")}</span>}
        </span>
        {labelEnd && <span className="label-end">{labelEnd}</span>}
      </span>
      {control}
      {error ? (
        <span className="field-error" id={msgId}>
          <Icon name="alertCircle" size={14} />
          <span>{error}</span>
        </span>
      ) : (
        hint && (
          <span className="hint" id={msgId}>
            {hint}
          </span>
        )
      )}
    </label>
  );
}

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "prefix"> & {
  /** Leading icon inside the field (search). */
  icon?: IconName;
  /** Fixed text before the value, in mono on a tinted cell (cal.example.com/). */
  prefix?: ReactNode;
  /** Muted text or a small control after the value (units, Available). */
  suffix?: ReactNode;
  invalid?: boolean;
  ref?: Ref<HTMLInputElement>;
};

/**
 * Text input with optional leading icon, prefix and suffix, all inside one control.
 * Passing an adornment prop, even one that is empty for now (`suffix={ok ? <Icon /> : undefined}`),
 * keeps the shell, so the input is not remounted (and does not lose focus) when it appears.
 */
export function Input(props: InputProps) {
  const { icon, prefix, suffix, invalid, className, disabled, ...rest } = props;
  const adorned = "icon" in props || "prefix" in props || "suffix" in props;
  if (!adorned)
    return (
      <input
        className={className}
        disabled={disabled}
        aria-invalid={invalid || rest["aria-invalid"] || undefined}
        {...rest}
      />
    );
  const cls = [
    "input-shell",
    prefix && "has-prefix",
    invalid && "invalid",
    disabled && "disabled",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <span className={cls}>
      {icon && <Icon name={icon} />}
      {prefix && <span className="prefix">{prefix}</span>}
      <input
        disabled={disabled}
        aria-invalid={invalid || rest["aria-invalid"] || undefined}
        {...rest}
      />
      {suffix && <span className="suffix">{suffix}</span>}
    </span>
  );
}

/** A search field with the leading search icon. */
export function SearchInput(props: Omit<InputProps, "icon" | "type">) {
  return <Input icon="search" type="search" {...props} />;
}

export function Switch({
  checked,
  onChange,
  disabled,
  label,
  id,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label?: string;
  id?: string;
}) {
  return (
    <span className="switch">
      <input
        id={id}
        type="checkbox"
        role="switch"
        aria-checked={checked}
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="track" />
    </span>
  );
}

/** A labelled on/off setting row: title, description and a switch. */
export function ToggleRow({
  title,
  description,
  checked,
  onChange,
  disabled,
}: {
  title: ReactNode;
  description?: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="toggle-row">
      <div className="stack-sm">
        <span className="strong">{title}</span>
        {description && <span className="muted small">{description}</span>}
      </div>
      <Switch
        checked={checked}
        onChange={onChange}
        disabled={disabled}
        label={typeof title === "string" ? title : undefined}
      />
    </div>
  );
}

/** Checkbox with a label and optional description. */
export function Checkbox({
  checked,
  onChange,
  label,
  description,
  disabled,
  indeterminate,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  indeterminate?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate);
  }, [indeterminate]);
  return (
    <label className="check">
      <input
        ref={ref}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        <span>{label}</span>
        {description && <span className="muted small">{description}</span>}
      </span>
    </label>
  );
}

/** Radio with a label and optional description; group them by `name`. */
export function Radio({
  name,
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className="check">
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onChange} />
      <span>
        <span>{label}</span>
        {description && <span className="muted small">{description}</span>}
      </span>
    </label>
  );
}

/**
 * A single field for a 6 digit code (sign in or authenticator). Keeps digits
 * only and calls `onComplete` as soon as the sixth digit is typed or pasted.
 */
export function CodeInput({
  value,
  onChange,
  onComplete,
  label,
  invalid,
  disabled,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  onComplete?: (v: string) => void;
  label: string;
  invalid?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  return (
    <input
      className="otp-input"
      value={value}
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]*"
      maxLength={6}
      placeholder="000000"
      aria-label={label}
      aria-invalid={invalid}
      disabled={disabled}
      // biome-ignore lint/a11y/noAutofocus: the code field is the only task on its step
      autoFocus={autoFocus}
      onChange={(e) => {
        const next = e.target.value.replace(/\D/g, "").slice(0, 6);
        onChange(next);
        if (next.length === 6 && next !== value) onComplete?.(next);
      }}
    />
  );
}
