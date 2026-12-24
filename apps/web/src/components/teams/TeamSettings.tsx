import type { Team } from "@marscal/contracts";
import { publicPath } from "@marscal/contracts";
import { type ReactNode, useEffect, useState } from "react";
import { ApiError, api } from "../../api";
import { useT } from "../../i18n";
import { useMe } from "../../session";
import { Alert, Button, Field, Input, SaveCapsule, useAction, useToast } from "../ui";
import { TEAM_ERRORS, UrlPreview } from "./TeamParts";
import { apiErrorText, SLUG_RE } from "./util";

/** A settings section: title and helper on the left, controls on the right. */
function SettingsSection({
  title,
  description,
  children,
  danger,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  danger?: boolean;
}) {
  return (
    <section className={`team-settings-section${danger ? " danger" : ""}`}>
      <div className="side">
        <h2>{title}</h2>
        {description && <p className="muted small">{description}</p>}
      </div>
      <div className="main">{children}</div>
    </section>
  );
}

export function TeamSettings({
  team,
  canDelete,
  onSaved,
  onDelete,
}: {
  team: Team;
  canDelete: boolean;
  onSaved: (team: Team) => void;
  onDelete: () => void;
}) {
  const t = useT();
  const me = useMe();
  const toast = useToast();
  const [name, setName] = useState(team.name);
  const [slug, setSlug] = useState(team.slug);
  const [description, setDescription] = useState(team.description);
  const { busy, error, run, setError } = useAction();

  useEffect(() => {
    setName(team.name);
    setSlug(team.slug);
    setDescription(team.description);
  }, [team]);

  const dirty = name !== team.name || slug !== team.slug || description !== team.description;
  const slugValid = SLUG_RE.test(slug);
  const nameValid = name.trim().length > 0;
  const valid = nameValid && slugValid;
  const slugTaken = error instanceof ApiError && error.code === "slug_taken";

  const save = async () => {
    if (!valid) return;
    const updated = await run(() =>
      api.updateTeam(team.id, { name: name.trim(), slug, description: description.trim() }),
    );
    if (updated) {
      toast(t("teams.details.saved"), "success");
      onSaved(updated);
    }
  };

  const discard = () => {
    setName(team.name);
    setSlug(team.slug);
    setDescription(team.description);
    setError(undefined);
  };

  return (
    <div className="team-settings">
      <SettingsSection
        title={t("teams.details.title")}
        description={t("teams.details.description")}
      >
        <form
          className="stack-lg"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {error && !slugTaken ? (
            <Alert tone="danger">{apiErrorText(t, error, TEAM_ERRORS)}</Alert>
          ) : null}
          <Field
            label={t("teams.field.name")}
            error={nameValid ? undefined : t("teams.field.nameRequired")}
          >
            <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="stack-sm">
            <Field
              label={t("teams.field.slug")}
              error={
                slugTaken
                  ? t("teams.error.slugTaken")
                  : slugValid
                    ? undefined
                    : t("teams.field.slugInvalid")
              }
            >
              <Input
                prefix={publicPath(me.organisationSlug, "/team/")}
                value={slug}
                maxLength={63}
                invalid={!slugValid || slugTaken}
                spellCheck={false}
                autoCapitalize="off"
                onChange={(e) => {
                  if (slugTaken) setError(undefined);
                  setSlug(e.target.value.toLowerCase());
                }}
              />
            </Field>
            <UrlPreview slug={slug} valid={slugValid && !slugTaken} />
            {slug !== team.slug && slugValid && !slugTaken && (
              <Alert tone="warning">{t("teams.field.slugChangeHint")}</Alert>
            )}
          </div>
          <Field
            label={t("teams.field.description")}
            optional
            hint={t("teams.field.descriptionHint")}
            labelEnd={<span className="figure-s">{`${description.length} / 2000`}</span>}
          >
            <textarea
              value={description}
              maxLength={2000}
              rows={4}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
        </form>
      </SettingsSection>

      <SettingsSection
        title={t("teams.delete.title")}
        description={t("teams.delete.sectionHint")}
        danger
      >
        <div className="danger-zone">
          <div className="grow">
            <p className="strong">{t("teams.delete.heading")}</p>
            <p className="muted small">{t("teams.delete.description")}</p>
            {!canDelete && <p className="small text-2 reason">{t("teams.delete.notAllowed")}</p>}
          </div>
          <Button
            variant="danger"
            icon="trash"
            onClick={onDelete}
            disabled={!canDelete}
            title={canDelete ? undefined : t("teams.delete.notAllowed")}
          >
            {t("teams.delete.button")}
          </Button>
        </div>
      </SettingsSection>

      <SaveCapsule
        dirty={dirty}
        saving={busy}
        onSave={() => void save()}
        onDiscard={discard}
        message={!valid && dirty ? t("teams.details.fixErrors") : undefined}
        error={!valid && dirty}
      />
    </div>
  );
}
