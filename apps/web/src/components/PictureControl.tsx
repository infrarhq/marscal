import { type ReactNode, useRef } from "react";
import { ApiError } from "../api";
import { useT } from "../i18n";
import { Icon } from "./icons";
import { Button, errorMessage } from "./ui";
import "./picture.css";

/** A picture with the buttons to choose another one and to take it away. */
export function PictureControl({
  preview,
  title,
  hint,
  present,
  uploadLabel,
  busy,
  disabled,
  error,
  onFile,
  onRemove,
}: {
  preview: ReactNode;
  title: string;
  hint: string;
  /** There is a picture now. */
  present: boolean;
  uploadLabel: string;
  busy?: boolean;
  disabled?: boolean;
  error?: unknown;
  onFile: (file: File) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="picture-control">
      {preview}
      <div className="picture-control-body">
        <span className="strong">{title}</span>
        <span className="small muted">{hint}</span>
        <div className="picture-control-actions">
          <Button
            size="sm"
            loading={busy}
            disabled={disabled}
            aria-label={present ? t("picture.changeOf", { name: title }) : undefined}
            onClick={() => input.current?.click()}
          >
            {present ? t("picture.change") : uploadLabel}
          </Button>
          {present && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || disabled}
              aria-label={t("picture.removeOf", { name: title })}
              onClick={onRemove}
            >
              {t("action.remove")}
            </Button>
          )}
        </div>
        {error ? (
          <span className="field-error" role="alert">
            <Icon name="alertCircle" size={14} />
            {/* Anything that is not an answer of the server comes from reading the file. */}
            {error instanceof ApiError || error instanceof TypeError
              ? errorMessage(error)
              : t("picture.unreadable")}
          </span>
        ) : null}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          // The same file can be chosen again.
          e.target.value = "";
          if (file) onFile(file);
        }}
      />
    </div>
  );
}
