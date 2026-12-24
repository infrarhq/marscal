import type { Workflow } from "@marscal/contracts";
import { useState } from "react";
import { api } from "../../api";
import { useTeamName } from "../../components/automation/OwnerSelect";
import {
  draftFromWorkflow,
  WorkflowComposer,
  type WorkflowDraft,
} from "../../components/automation/WorkflowDrawer";
import {
  describeAction,
  isTimed,
  offsetOrder,
  shortOffset,
  TRIGGER_ICON,
  TRIGGERS,
  toInput,
} from "../../components/automation/workflowText";
import { Icon, type IconName } from "../../components/icons";
import { apiErrorText } from "../../components/teams/util";
import {
  Badge,
  Button,
  Empty,
  ErrorNote,
  OverflowMenu,
  PageChrome,
  PageHead,
  RefetchLine,
  Skeleton,
  Switch,
  useConfirm,
  useLoad,
  useToast,
} from "../../components/ui";
import { plural, type TFunction, useT } from "../../i18n";
import "../../components/automation/automation.css";

type TemplateKey = "reminder" | "followUp" | "inbox";

function templateDraft(t: TFunction, key: TemplateKey): WorkflowDraft {
  const base = {
    teamId: null,
    active: true,
    eventTypeIds: [],
    emailTo: "",
    name: t(`workflows.tpl.${key}.name`),
    subject: t(`workflows.tpl.${key}.subject`),
    body: t(`workflows.tpl.${key}.body`),
  };
  if (key === "reminder")
    return {
      ...base,
      trigger: "before_start",
      offsetValue: "24",
      offsetUnit: "hours",
      action: "email_attendees",
    };
  if (key === "followUp")
    return {
      ...base,
      trigger: "after_end",
      offsetValue: "1",
      offsetUnit: "hours",
      action: "email_attendees",
    };
  return {
    ...base,
    trigger: "booked",
    offsetValue: "0",
    offsetUnit: "minutes",
    action: "email_address",
  };
}

function blankDraft(): WorkflowDraft {
  return {
    name: "",
    teamId: null,
    trigger: "before_start",
    offsetValue: "1",
    offsetUnit: "hours",
    action: "email_attendees",
    emailTo: "",
    subject: "",
    body: "",
    active: true,
    eventTypeIds: [],
  };
}

const TEMPLATES: { key: TemplateKey; icon: IconName }[] = [
  { key: "reminder", icon: "clock" },
  { key: "followUp", icon: "mail" },
  { key: "inbox", icon: "users" },
];

/** Placeholder with the geometry of a group of workflow rows. */
function WorkflowsSkeleton() {
  return (
    <div className="wf-groups" aria-busy="true">
      {[
        { id: "a", rows: 2 },
        { id: "b", rows: 1 },
      ].map(({ id, rows }) => (
        <div key={id} className="wf-group">
          <Skeleton width={160} height={14} />
          <div className="card">
            {Array.from({ length: rows }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
              <div key={i} className="list-row divided wf-row">
                <span className="wf-offset">
                  <Skeleton width={36} height={20} />
                </span>
                <span className="body">
                  <Skeleton width="40%" height={16} />
                  <Skeleton width="28%" height={14} />
                </span>
                <Skeleton width={88} height={20} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function WorkflowsPage() {
  const t = useT();
  const toast = useToast();
  const confirm = useConfirm();
  const teamName = useTeamName();
  const { data, error, loading, reload, setData } = useLoad(() => api.workflows());
  const events = useLoad(() => api.eventTypes());
  const [editing, setEditing] = useState<{
    id: string | null;
    draft: WorkflowDraft;
    focusEvents?: boolean;
  } | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);

  const open = (draft: WorkflowDraft, id: string | null = null, focusEvents = false) =>
    setEditing({ id, draft, focusEvents });

  const toggle = async (w: Workflow, active: boolean) => {
    setToggling(w.id);
    try {
      const updated = await api.updateWorkflow(w.id, toInput(w, { active }));
      setData((list) => list?.map((x) => (x.id === w.id ? updated : x)));
      toast(
        active
          ? t("workflows.activated", { name: w.name })
          : t("workflows.paused", { name: w.name }),
        "success",
      );
    } catch (err) {
      toast(apiErrorText(t, err), "danger");
    } finally {
      setToggling(null);
    }
  };

  const remove = async (w: Workflow) => {
    const ok = await confirm({
      title: t("workflows.deleteTitle", { name: w.name }),
      message: t("workflows.deleteMessage"),
      consequences: [
        ...(w.eventTypeIds.length > 0
          ? [
              {
                icon: "calendar" as const,
                text: plural(t, "workflows.deleteRuns", w.eventTypeIds.length),
              },
            ]
          : []),
        { icon: "mail" as const, text: t("workflows.deleteNoGuest") },
      ],
      confirmLabel: t("workflows.deleteConfirm"),
    });
    if (!ok) return;
    try {
      await api.deleteWorkflow(w.id);
      setData((list) => list?.filter((x) => x.id !== w.id));
      toast(t("workflows.deleted"), "success");
    } catch (err) {
      toast(apiErrorText(t, err), "danger");
    }
  };

  const newButton = (
    <Button variant="primary" icon="plus" onClick={() => open(blankDraft())}>
      {t("workflows.new")}
    </Button>
  );

  const groups = TRIGGERS.map((trigger) => ({
    trigger,
    items: (data ?? [])
      .filter((w) => w.trigger === trigger)
      .sort((a, b) => offsetOrder(a) - offsetOrder(b)),
  })).filter((g) => g.items.length > 0);

  return (
    <>
      <PageChrome actions={newButton} />
      <PageHead title={t("nav.workflows")} lead={t("workflows.subtitle")} />

      {loading && !data ? (
        <WorkflowsSkeleton />
      ) : error && !data ? (
        <ErrorNote error={error} title={t("workflows.loadError")} onRetry={() => void reload()} />
      ) : !data || data.length === 0 ? (
        <div className="wf-first-run">
          <section className="wf-templates" aria-labelledby="wf-templates-title">
            <div className="wf-templates-head">
              <h2 id="wf-templates-title">{t("workflows.templates.title")}</h2>
              <p className="muted small">{t("workflows.templates.description")}</p>
            </div>
            <div className="wf-template-grid">
              {TEMPLATES.map((tpl) => (
                <button
                  key={tpl.key}
                  type="button"
                  className="wf-template"
                  onClick={() => open(templateDraft(t, tpl.key))}
                >
                  <span className="icon-tile">
                    <Icon name={tpl.icon} size={16} />
                  </span>
                  <span className="wf-template-title">{t(`workflows.tpl.${tpl.key}.title`)}</span>
                  <span className="wf-template-desc">
                    {t(`workflows.tpl.${tpl.key}.description`)}
                  </span>
                  <span className="wf-template-subject truncate">
                    {t(`workflows.tpl.${tpl.key}.subject`)}
                  </span>
                  <span className="wf-template-cta">
                    {t("workflows.templates.use")}
                    <Icon name="arrowRight" size={14} />
                  </span>
                </button>
              ))}
            </div>
          </section>
          <div className="card">
            <Empty
              icon="zap"
              title={t("workflows.empty.title")}
              action={
                <Button icon="plus" onClick={() => open(blankDraft())}>
                  {t("workflows.new")}
                </Button>
              }
            >
              {t("workflows.empty.body")}
            </Empty>
          </div>
        </div>
      ) : (
        <>
          <div className="wf-templates-line">
            <span className="wf-templates-label">{t("workflows.templates.title")}</span>
            {TEMPLATES.map((tpl) => (
              <Button
                key={tpl.key}
                size="sm"
                variant="ghost"
                onClick={() => open(templateDraft(t, tpl.key))}
              >
                {t(`workflows.tpl.${tpl.key}.title`)}
              </Button>
            ))}
          </div>

          {error && (
            <ErrorNote
              error={error}
              title={t("workflows.loadError")}
              onRetry={() => void reload()}
            />
          )}

          <div className="wf-groups">
            <RefetchLine active={loading} />
            {groups.map((g) => (
              <section key={g.trigger} className="wf-group" aria-labelledby={`wf-g-${g.trigger}`}>
                <h2 id={`wf-g-${g.trigger}`} className="wf-group-title">
                  {t(`workflows.trigger.${g.trigger}`)}
                </h2>
                <div className="card">
                  {g.items.map((w) => {
                    const team = w.teamId
                      ? (teamName(w.teamId) ?? t("workflows.teamFallback"))
                      : null;
                    const noEvents = w.eventTypeIds.length === 0;
                    return (
                      <div
                        key={w.id}
                        className={`list-row divided wf-row${w.active ? "" : " paused"}${editing?.id === w.id ? " selected" : ""}`}
                      >
                        <span className="wf-offset" aria-hidden="true">
                          {isTimed(w.trigger) ? (
                            <span className="wf-offset-figure">
                              {shortOffset(t, w.offsetMinutes)}
                            </span>
                          ) : (
                            <Icon name={TRIGGER_ICON[w.trigger]} size={16} />
                          )}
                        </span>
                        <span className="body">
                          <span className="title wf-row-title">
                            <button
                              type="button"
                              className="wf-row-open truncate"
                              aria-label={t("workflows.editNamed", { name: w.name })}
                              onClick={() => open(draftFromWorkflow(w), w.id)}
                            >
                              {w.name}
                            </button>
                            {team && <Badge>{team}</Badge>}
                          </span>
                          <span className="meta">
                            {isTimed(w.trigger) && (
                              <span className="sr-only">{shortOffset(t, w.offsetMinutes)} · </span>
                            )}
                            <span className="truncate">
                              {describeAction(t, w.action, w.emailTo)}
                              {!noEvents &&
                                ` · ${plural(t, "workflows.eventCount", w.eventTypeIds.length)}`}
                            </span>
                            {noEvents && (
                              <span className="wf-never">
                                <Icon name="alert" size={14} />
                                {t("workflows.neverRuns")}
                                <button
                                  type="button"
                                  className="link-btn"
                                  onClick={() => open(draftFromWorkflow(w), w.id, true)}
                                >
                                  {t("workflows.linkEvents")}
                                </button>
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="trail">
                          <span className="wf-state" aria-hidden="true">
                            {w.active ? t("workflows.state.on") : t("workflows.state.paused")}
                          </span>
                          <Switch
                            checked={w.active}
                            disabled={toggling === w.id}
                            label={t("workflows.toggle", { name: w.name })}
                            onChange={(active) => void toggle(w, active)}
                          />
                          <OverflowMenu
                            label={t("workflows.menu", { name: w.name })}
                            items={[
                              {
                                label: t("action.edit"),
                                icon: "edit",
                                onSelect: () => open(draftFromWorkflow(w), w.id),
                              },
                              {
                                label: t("action.delete"),
                                icon: "trash",
                                danger: true,
                                divider: true,
                                onSelect: () => void remove(w),
                              },
                            ]}
                          />
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </>
      )}

      {editing && (
        <WorkflowComposer
          workflowId={editing.id}
          initial={editing.draft}
          focusEvents={editing.focusEvents}
          eventTypes={events.data}
          eventTypesError={events.error}
          onRetryEventTypes={() => void events.reload()}
          onClose={() => setEditing(null)}
          onSaved={(w, created) => {
            setEditing(null);
            const saved = created ? t("workflows.created", { name: w.name }) : t("workflows.saved");
            const applied =
              w.appliedTo === undefined
                ? ""
                : w.appliedTo === 0
                  ? t("workflows.applied_none")
                  : plural(t, "workflows.applied", w.appliedTo);
            toast([saved, applied].filter(Boolean).join(". "), "success");
            void reload();
          }}
        />
      )}
    </>
  );
}
