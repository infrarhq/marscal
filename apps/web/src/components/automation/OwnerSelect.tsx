import type { Me } from "@marscal/contracts";
import { useT } from "../../i18n";
import { useMe } from "../../session";
import { Field } from "../ui";

/**
 * Picks who owns a new workflow, webhook or routing form: the signed-in user
 * or one of the teams they own or administer. `null` means personal.
 */
export function OwnerSelect({
  value,
  onChange,
  teams,
  hint,
}: {
  value: string | null;
  onChange: (teamId: string | null) => void;
  teams: Me["teams"];
  hint?: string;
}) {
  const t = useT();
  const me = useMe();
  return (
    <Field label={t("teams.owner.label")} hint={hint}>
      <select value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{t("teams.owner.me", { name: me.name })}</option>
        {teams.map((team) => (
          <option key={team.id} value={team.id}>
            {t("teams.owner.team", { name: team.name })}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Team name for a resource scoped to a team, from the session's memberships. */
export function useTeamName() {
  const me = useMe();
  return (teamId: string | null) => me.teams.find((team) => team.id === teamId)?.name ?? null;
}
