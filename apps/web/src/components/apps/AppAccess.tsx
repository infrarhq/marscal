import type { AppScope } from "@marscal/contracts";
import { useT } from "../../i18n";
import { ToggleRow } from "../ui";
import "./apps.css";

export interface Access {
  write: boolean;
  manage: boolean;
}

/** What an app may do: reading always, and a switch for each kind of change it can get. */
export function AppAccess({
  name,
  scopes,
  value,
  onChange,
  disabled,
}: {
  name: string;
  /** The permissions to offer. */
  scopes: readonly AppScope[];
  value: Access;
  onChange: (value: Access) => void;
  disabled?: boolean;
}) {
  const t = useT();
  return (
    <div className="app-access">
      <div className="app-access-read">
        <span className="strong">{t("connect.read")}</span>
        <span className="muted small">{t("connect.readHint")}</span>
      </div>
      {scopes.includes("marscal:write") && (
        <ToggleRow
          title={t("connect.write")}
          description={t("connect.writeHint", { name })}
          checked={value.write}
          onChange={(write) => onChange({ ...value, write })}
          disabled={disabled}
        />
      )}
      {scopes.includes("marscal:manage") && (
        <ToggleRow
          title={t("connect.manageSetup")}
          description={t("connect.manageSetupHint")}
          checked={value.manage}
          onChange={(manage) => onChange({ ...value, manage })}
          disabled={disabled}
        />
      )}
    </div>
  );
}
