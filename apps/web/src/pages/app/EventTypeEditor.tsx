import type { EventType } from "@marscal/contracts";
import { publicPath } from "@marscal/contracts";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ApiError, api } from "../../api";
import { BasicsSection, LOCATION_OPTIONS } from "../../components/events/BasicsSection";
import { AtAGlance, BookingPreview, HostsAside } from "../../components/events/EditorAside";
import {
  DeleteEventDialog,
  DuplicateDialog,
  LeaveDialog,
} from "../../components/events/EventDialogs";
import {
  advancedOnCount,
  buildInput,
  type EditorTab,
  type EventForm,
  editedSections,
  emptyForm,
  eventColorVars,
  formProblems,
  fromEvent,
  tabForApiError,
} from "../../components/events/eventForm";
import "../../components/events/events.css";
import { ReadOnlySection } from "../../components/events/ReadOnlyView";
import {
  AdvancedSection,
  HostsSection,
  LimitsSection,
} from "../../components/events/SettingsSections";
import { QuestionBuilder } from "../../components/forms/QuestionBuilder";
import { Icon, type IconName } from "../../components/icons";
import {
  Alert,
  Badge,
  buttonClass,
  CommandBar,
  CopyButton,
  Empty,
  ErrorNote,
  isNotFound,
  PageChrome,
  type SaveState,
  Skeleton,
  Switch,
  useAction,
  useLoad,
  useToast,
  useUnsavedWarning,
} from "../../components/ui";
import { useT } from "../../i18n";
import { formatDuration } from "../../lib/time";
import { useMe } from "../../session";

const SECTIONS: { tab: EditorTab; icon: IconName }[] = [
  { tab: "basics", icon: "edit" },
  { tab: "limits", icon: "clock" },
  { tab: "form", icon: "layers" },
  { tab: "hosts", icon: "users" },
  { tab: "advanced", icon: "settings" },
];
const isTab = (v: string | null): v is EditorTab => v !== null && SECTIONS.some((s) => s.tab === v);

export function EventTypeEditor() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const team = params.get("team");
  return <Editor key={id ?? `new-${team ?? ""}`} id={id ?? null} teamParam={team} />;
}

function Editor({ id, teamParam }: { id: string | null; teamParam: string | null }) {
  const t = useT();
  const event = useLoad(() => (id ? api.eventType(id) : Promise.resolve(null)), [id]);
  const listCrumb = { label: t("nav.eventTypes"), to: "/app/event-types" };

  if (event.loading && event.data === undefined) {
    return (
      <>
        <PageChrome crumbs={[listCrumb, { label: "…" }]} title={t("nav.eventTypes")} />
        <EditorSkeleton />
      </>
    );
  }
  if (event.error) {
    const notFound = isNotFound(event.error);
    return (
      <>
        <PageChrome
          crumbs={notFound ? [listCrumb, { label: t("events.notFound.title") }] : [listCrumb]}
        />
        {notFound ? (
          <div className="ev-state">
            <Empty
              icon="calendar"
              title={t("events.notFound.title")}
              action={
                <Link className={buttonClass({ variant: "primary" })} to="/app/event-types">
                  {t("events.notFound.back")}
                </Link>
              }
            >
              {t("events.notFound.body")}
            </Empty>
          </div>
        ) : (
          <ErrorNote
            title={t("events.loadError")}
            error={event.error}
            onRetry={() => event.reload()}
          />
        )}
      </>
    );
  }
  return <EditorForm event={event.data ?? null} teamParam={teamParam} />;
}

function EditorSkeleton() {
  return (
    <div aria-busy="true">
      <div className="ev-head">
        <Skeleton height={48} width={48} radius={12} />
        <div className="stack-sm" style={{ flex: 1 }}>
          <Skeleton height={28} width="36%" />
          <Skeleton height={14} width="24%" />
        </div>
      </div>
      <div className="ev-editor">
        <div className="ev-rail">
          {SECTIONS.slice(0, 4).map((s) => (
            <Skeleton key={s.tab} height={32} />
          ))}
        </div>
        <div className="ev-main stack-lg">
          <Skeleton height={24} width="30%" />
          <Skeleton height={36} />
          <Skeleton height={36} />
          <Skeleton height={88} />
          <Skeleton height={36} width="70%" />
        </div>
        <div className="ev-aside">
          <Skeleton height={360} radius={12} />
        </div>
      </div>
    </div>
  );
}

function EditorForm({ event, teamParam }: { event: EventType | null; teamParam: string | null }) {
  const t = useT();
  const me = useMe();
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const save = useAction();
  const side = useAction();

  const isCreate = event === null;
  const teamId = event ? event.teamId : teamParam;
  const team = teamId ? me.teams.find((x) => x.id === teamId) : undefined;
  const canManage = !teamId || me.isAdmin || team?.role === "owner" || team?.role === "admin";

  const [baseline, setBaseline] = useState<EventForm>(() =>
    event
      ? fromEvent(event, me.timezone)
      : emptyForm({
          timezone: me.timezone,
          team: Boolean(teamId),
          hostId: team ? me.id : undefined,
        }),
  );
  const [form, setForm] = useState<EventForm>(baseline);
  const [showProblems, setShowProblems] = useState(false);
  const [current, setCurrent] = useState<EventType | null>(event);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [dupOpen, setDupOpen] = useState(false);
  // Bumped on Discard so sections drop local state (custom length, open panels).
  const [formKey, setFormKey] = useState(0);
  const mainRef = useRef<HTMLDivElement>(null);
  const listedId = useId();
  const railId = useId();

  const param = params.get("section");
  const tab: EditorTab = isTab(param) && (param !== "hosts" || teamId) ? param : "basics";
  const setTab = (next: EditorTab) => {
    setParams(
      (p) => {
        const out = new URLSearchParams(p);
        if (next === "basics") out.delete("section");
        else out.set("section", next);
        return out;
      },
      { replace: true },
    );
  };

  const schedules = useLoad(() => (teamId ? Promise.resolve([]) : api.schedules()), [teamId]);
  const members = useLoad(() => (teamId ? api.members(teamId) : Promise.resolve([])), [teamId]);

  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(baseline), [form, baseline]);
  const unsaved = canManage && (dirty || (isCreate && form.title.trim() !== ""));
  useUnsavedWarning(unsaved);

  const problems = useMemo(() => formProblems(form, Boolean(teamId)), [form, teamId]);
  const invalid = useMemo(
    () => new Set(showProblems ? problems.map((p) => p.field) : []),
    [problems, showProblems],
  );
  const tabsWithProblems = new Set(showProblems ? problems.map((p) => p.tab) : []);
  const apiTab =
    save.error instanceof ApiError ? tabForApiError(save.error.code, save.error.message) : null;
  if (apiTab) tabsWithProblems.add(apiTab);
  const edited = useMemo(() => editedSections(form, baseline), [form, baseline]);

  const set = (patch: Partial<EventForm>) => setForm((f) => ({ ...f, ...patch }));

  const prefix = (() => {
    if (current)
      return current.bookingPath.slice(0, current.bookingPath.length - current.slug.length);
    return publicPath(me.organisationSlug, team ? `/team/${team.slug}/` : `/${me.username}/`);
  })();
  const pagePath = prefix.replace(/\/$/, "");

  // On phones the rail scrolls sideways: keep the current section in view.
  const railRef = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the section changes
  useEffect(() => {
    const rail = railRef.current;
    const item = rail?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!rail || !item || rail.scrollWidth <= rail.clientWidth) return;
    rail.scrollLeft = Math.max(0, item.offsetLeft - rail.offsetLeft - 16);
  }, [tab]);

  // Surface the section of an API validation error.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when a new error arrives
  useEffect(() => {
    const err = save.error;
    if (err instanceof ApiError) {
      const target = tabForApiError(err.code, err.message);
      if (target) setTab(target);
    }
  }, [save.error]);

  // One guard for every in-app link while there are unsaved changes.
  useEffect(() => {
    if (!unsaved) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
        return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!(a instanceof HTMLAnchorElement) || a.target === "_blank" || a.hasAttribute("download"))
        return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      setLeaveTo(`${url.pathname}${url.search}${url.hash}`);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [unsaved]);

  if (teamId && !team && !me.isAdmin) {
    return (
      <>
        <PageChrome
          crumbs={[
            { label: t("nav.eventTypes"), to: "/app/event-types" },
            { label: t("events.newTitle") },
          ]}
        />
        <div className="ev-state">
          <Empty
            icon="lock"
            title={t("events.noTeamAccessTitle")}
            action={
              <Link className={buttonClass({ variant: "primary" })} to="/app/event-types">
                {t("events.notFound.back")}
              </Link>
            }
          >
            {t("events.noTeamAccess")}
          </Empty>
        </div>
      </>
    );
  }

  async function onSave(opts: { stay?: boolean } = {}): Promise<boolean> {
    if (problems.length > 0) {
      setShowProblems(true);
      const first = problems[0];
      if (first) setTab(first.tab);
      mainRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      return false;
    }
    const input = buildInput(form, { teamId, isCreate, position: current?.position });
    const saved = await save.run(() =>
      current ? api.updateEventType(current.id, input) : api.createEventType(input),
    );
    if (!saved) return false;
    setShowProblems(false);
    const next = fromEvent(saved, me.timezone);
    setBaseline(next);
    setForm(next);
    setCurrent(saved);
    if (isCreate) {
      toast(t("events.toast.created", { title: saved.title }), "success", {
        action: {
          label: t("action.copyLink"),
          onClick: () =>
            void navigator.clipboard
              .writeText(`${window.location.origin}${saved.bookingPath}`)
              .catch(() => toast(t("events.toast.copyFailed"), "danger")),
        },
      });
      if (!opts.stay) navigate(`/app/event-types/${saved.id}`, { replace: true });
    } else {
      toast(t("events.toast.saved"), "success");
    }
    return true;
  }

  async function duplicateNow() {
    if (!current) return;
    const copy = await side.run(() => api.duplicateEventType(current.id));
    setDupOpen(false);
    if (copy) {
      toast(t("events.toast.duplicated"), "success");
      setBaseline(form);
      navigate(`/app/event-types/${copy.id}`);
    }
  }

  const copyLink = async () => {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${current.bookingPath}`);
      toast(t("events.toast.linkCopied"), "success");
    } catch {
      toast(t("events.toast.copyFailed"), "danger");
    }
  };

  const discard = () => {
    setForm(baseline);
    setFormKey((k) => k + 1);
    setShowProblems(false);
    save.setError(undefined);
  };

  const title = form.title.trim() || (isCreate ? t("events.newTitle") : t("events.untitled"));
  const defaultSchedule = schedules.data?.find((s) => s.isDefault);
  const schedule = teamId
    ? null
    : form.scheduleId
      ? (schedules.data?.find((s) => s.id === form.scheduleId) ?? undefined)
      : defaultSchedule;
  const sections = SECTIONS.filter((s) => s.tab !== "hosts" || teamId);
  const savedNames = new Map((current?.hosts ?? []).map((h) => [h.user.id, h.user.name]));
  const memberNames = (members.data ?? [])
    .filter((m) => form.hosts.some((h) => h.userId === m.user.id))
    .map((m) => m.user.name);

  const summary = (s: EditorTab): string | null => {
    if (s === "basics")
      return Number.isInteger(form.durationMinutes) && form.durationMinutes >= 5
        ? formatDuration(t, form.durationMinutes)
        : null;
    if (s === "limits")
      return form.windowUnlimited
        ? t("events.rail.noLimit")
        : /^\d+$/.test(form.windowDays.trim()) && Number(form.windowDays) > 0
          ? t("events.short.days", { count: Number(form.windowDays) })
          : null;
    if (s === "form") return String(form.questions.length);
    if (s === "hosts") return String(form.hosts.length);
    const on = advancedOnCount(form);
    return on > 0 ? t("events.rail.on", { count: on }) : null;
  };

  const saveState: SaveState = isCreate
    ? save.busy
      ? "saving"
      : "new"
    : save.busy
      ? "saving"
      : save.error && dirty
        ? "error"
        : dirty
          ? "dirty"
          : "saved";

  const locationIcon =
    LOCATION_OPTIONS.find((l) => l.kind === form.locationKind)?.icon ?? "calendar";

  return (
    <>
      <PageChrome
        crumbs={[{ label: t("nav.eventTypes"), to: "/app/event-types" }, { label: title }]}
        actions={
          canManage ? (
            <CommandBar
              state={saveState}
              onSave={() => void onSave()}
              onDiscard={discard}
              saveLabel={isCreate ? t("events.create") : undefined}
              menu={
                current
                  ? [
                      { label: t("action.copyLink"), icon: "link", onSelect: copyLink },
                      {
                        label: t("action.duplicate"),
                        icon: "copy",
                        disabled: side.busy,
                        onSelect: () => (dirty ? setDupOpen(true) : void duplicateNow()),
                      },
                      {
                        label: t("events.delete.menu"),
                        icon: "trash",
                        danger: true,
                        divider: true,
                        onSelect: () => setDeleting(true),
                      },
                    ]
                  : undefined
              }
              menuLabel={t("events.moreActions")}
            >
              {isCreate ? (
                <Link className={buttonClass({ variant: "ghost" })} to="/app/event-types">
                  {t("action.cancel")}
                </Link>
              ) : (
                current && (
                  <a
                    className={buttonClass({})}
                    href={current.bookingPath}
                    target="_blank"
                    rel="noreferrer"
                    title={dirty ? t("events.previewSavedHint") : t("events.viewBookingPage")}
                  >
                    <Icon name="eye" size={16} />
                    {t("action.preview")}
                  </a>
                )
              )}
            </CommandBar>
          ) : current ? (
            <div className="row" style={{ gap: 8 }}>
              <CopyButton
                text={`${window.location.origin}${current.bookingPath}`}
                label={t("action.copyLink")}
                size="md"
              />
              <a
                className={buttonClass({ variant: "primary" })}
                href={current.bookingPath}
                target="_blank"
                rel="noreferrer"
              >
                <Icon name="external" size={16} />
                {t("events.viewBookingPage")}
              </a>
            </div>
          ) : undefined
        }
      />

      <div className="ev-head">
        <span className="ev-head-tile" style={eventColorVars(form.color)} aria-hidden="true">
          <Icon name={locationIcon} size={20} />
        </span>
        <div className="ev-head-text">
          <h1 className="truncate">{title}</h1>
          <div className="ev-head-meta">
            {isCreate ? (
              <span>
                {team ? t("events.newTeamSubtitle", { team: team.name }) : t("events.newSubtitle")}
              </span>
            ) : (
              <span className="ev-head-link">
                <span className="mono truncate">{`${window.location.host}${prefix}${form.slug}`}</span>
                {current && (
                  <CopyButton
                    text={`${window.location.origin}${current.bookingPath}`}
                    iconOnly
                    variant="ghost"
                    label={t("action.copyLink")}
                  />
                )}
              </span>
            )}
            {team && (
              <span className="ev-head-fact">
                <Icon name="users" size={14} />
                {t("events.teamEventOf", { team: team.name })}
              </span>
            )}
            {!canManage && (
              <Badge outline>
                <Icon name="lock" size={12} />
                {t("events.viewOnly")}
              </Badge>
            )}
          </div>
        </div>
        {canManage && (
          <label className="ev-listed" htmlFor={listedId}>
            <span className="ev-listed-text">
              <span className="strong">
                {team ? t("events.listed.titleTeam") : t("events.listed.title")}
              </span>
              <span className="xsmall muted">
                {form.hidden
                  ? t("events.listed.hidden")
                  : t("events.listed.visible", { page: "\u0000" })
                      .split("\u0000")
                      .flatMap((part, i) =>
                        i === 0
                          ? [part]
                          : [
                              <span
                                key="page"
                                className="ev-listed-url"
                                title={`${window.location.host}${pagePath}`}
                              >
                                {`${window.location.host}${pagePath}`}
                              </span>,
                              part,
                            ],
                      )}
              </span>
            </span>
            <Switch
              id={listedId}
              checked={!form.hidden}
              onChange={(on) => set({ hidden: !on })}
              label={team ? t("events.listed.titleTeam") : t("events.listed.title")}
            />
          </label>
        )}
      </div>

      {!canManage && (
        <div className="ev-readonly">
          <Alert tone="info">{t("events.readOnly")}</Alert>
        </div>
      )}

      <div className="ev-editor">
        <div className="ev-rail-wrap">
          <div
            ref={railRef}
            className="ev-rail"
            role="tablist"
            aria-orientation="vertical"
            aria-label={t("events.sections")}
            onKeyDown={(e) => {
              if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
              e.preventDefault();
              const i = sections.findIndex((s) => s.tab === tab);
              const fwd = e.key === "ArrowDown" || e.key === "ArrowRight";
              const next = sections[(i + (fwd ? 1 : -1) + sections.length) % sections.length];
              if (!next) return;
              setTab(next.tab);
              e.currentTarget.querySelector<HTMLElement>(`[data-tab="${next.tab}"]`)?.focus();
            }}
          >
            {sections.map((s) => {
              const problem = tabsWithProblems.has(s.tab);
              const fig = summary(s.tab);
              return (
                <button
                  key={s.tab}
                  type="button"
                  role="tab"
                  id={`${railId}-${s.tab}`}
                  aria-controls={`${railId}-panel`}
                  data-tab={s.tab}
                  aria-selected={tab === s.tab}
                  tabIndex={tab === s.tab ? 0 : -1}
                  className="ev-rail-item"
                  onClick={() => setTab(s.tab)}
                >
                  <Icon name={s.icon} size={16} />
                  <span className="label">{t(`events.tab.${s.tab}`)}</span>
                  {problem ? (
                    <span className="ev-dot danger" title={t("events.tabHasErrors")}>
                      <span className="sr-only">{t("events.tabHasErrors")}</span>
                    </span>
                  ) : edited.has(s.tab) && !isCreate ? (
                    <span className="ev-dot" title={t("events.rail.edited")}>
                      <span className="sr-only">{t("events.rail.edited")}</span>
                    </span>
                  ) : null}
                  {fig && <span className="fig">{fig}</span>}
                </button>
              );
            })}
          </div>
          {dirty && !isCreate && (
            <p className="ev-rail-legend">
              <span className="ev-dot" aria-hidden="true" />
              {t("events.rail.legend")}
            </p>
          )}
        </div>

        <div
          className="ev-main"
          ref={mainRef}
          id={`${railId}-panel`}
          role="tabpanel"
          aria-labelledby={`${railId}-${tab}`}
        >
          {showProblems && problems.length > 0 && (
            <Alert tone="danger" title={t("events.problems.title")}>
              <div className="ev-problems">
                {problems.map((p) => (
                  <button
                    key={`${p.tab}-${p.field}-${p.message}`}
                    type="button"
                    className="ev-problem"
                    onClick={() => setTab(p.tab)}
                  >
                    <span className="strong">{t(`events.tab.${p.tab}`)}</span>
                    {t(p.message)}
                  </button>
                ))}
              </div>
            </Alert>
          )}
          {Boolean(save.error || side.error) && (
            <ErrorNote title={t("events.saveFailed")} error={save.error ?? side.error} />
          )}
          <div className="ev-section-head">
            <h2>{t(`events.tab.${tab}`)}</h2>
            <p className="muted">
              {tab === "hosts" ? t("events.section.hosts", { title }) : t(`events.section.${tab}`)}
            </p>
          </div>
          {!canManage ? (
            <ReadOnlySection
              tab={tab}
              form={form}
              prefix={prefix}
              team={Boolean(teamId)}
              schedules={schedules.data}
              members={members.data}
              savedNames={savedNames}
            />
          ) : (
            <fieldset className="ev-fieldset" key={formKey}>
              {tab === "basics" && (
                <BasicsSection
                  form={form}
                  set={set}
                  invalid={invalid}
                  prefix={prefix}
                  isCreate={isCreate}
                />
              )}
              {tab === "limits" && (
                <LimitsSection
                  form={form}
                  set={set}
                  invalid={invalid}
                  team={Boolean(teamId)}
                  schedules={schedules.data}
                  schedulesLoading={schedules.loading}
                />
              )}
              {tab === "form" && (
                <div className="ev-blocks">
                  <section className="ev-block">
                    <div className="ev-block-head">
                      <div>
                        <h3>{t("events.form.always")}</h3>
                        <p className="muted small">{t("events.form.builtIn")}</p>
                      </div>
                    </div>
                    <ul className="ev-builtin">
                      {(
                        [
                          ["name", "user"],
                          ["email", "mail"],
                          ...(form.locationKind === "phone" ? [["phone", "phone"]] : []),
                          ["notes", "list"],
                        ] as [string, IconName][]
                      ).map(([key, icon]) => (
                        <li key={key}>
                          <span className="icon-tile">
                            <Icon name={icon} size={16} />
                          </span>
                          <span className="grow">{t(`events.preview.${key}`)}</span>
                          <span className="ev-builtin-tag">
                            <Icon name="lock" size={12} />
                            {t("events.form.builtInTag")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                  <section className="ev-block">
                    <div className="ev-block-head">
                      <div>
                        <h3>{t("events.form.yours")}</h3>
                        <p className="muted small">{t("events.form.hint")}</p>
                      </div>
                    </div>
                    <QuestionBuilder
                      value={form.questions}
                      onChange={(questions) => set({ questions })}
                      showErrors={invalid.has("questions")}
                    />
                  </section>
                </div>
              )}
              {tab === "advanced" && <AdvancedSection form={form} set={set} invalid={invalid} />}
              {tab === "hosts" && teamId && (
                <HostsSection
                  form={form}
                  set={set}
                  invalid={invalid}
                  members={members.data}
                  membersError={members.error}
                  membersLoading={members.loading}
                  onRetry={() => members.reload()}
                  meId={me.id}
                  savedNames={savedNames}
                />
              )}
            </fieldset>
          )}
        </div>

        <aside className="ev-aside" aria-label={t("events.preview.label")}>
          {tab === "hosts" && teamId ? (
            <HostsAside
              form={form}
              members={members.data}
              savedNames={savedNames}
              loading={members.loading}
              failed={Boolean(members.error)}
            />
          ) : (
            <>
              <div className="ev-aside-head">
                <span className="overline">{t("events.preview.title")}</span>
                <span className="ev-live-note">
                  <span className="ev-dot live" aria-hidden="true" />
                  {t("events.preview.live")}
                </span>
              </div>
              <BookingPreview
                form={form}
                hostName={team ? team.name : me.name}
                hostNames={team ? memberNames : undefined}
                mode={tab === "form" ? "form" : "calendar"}
                schedule={schedule}
                scheduleLoading={schedules.loading}
                hour12={me.timeFormat === 12}
              />
            </>
          )}
          <AtAGlance
            form={form}
            team={Boolean(teamId)}
            hostCount={form.hosts.length}
            scheduleName={schedule ? schedule.name : null}
            onOpen={setTab}
          />
        </aside>
      </div>

      {leaveTo !== null && (
        <LeaveDialog
          saving={save.busy}
          canSave={canManage}
          onStay={() => setLeaveTo(null)}
          onDiscard={() => {
            const to = leaveTo;
            setLeaveTo(null);
            navigate(to);
          }}
          onSave={async () => {
            const to = leaveTo;
            const ok = await onSave({ stay: true });
            setLeaveTo(null);
            if (ok) navigate(to);
          }}
        />
      )}
      {deleting && current && (
        <DeleteEventDialog
          event={{ ...current, color: form.color }}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            setDeleting(false);
            setBaseline(form);
            toast(t("events.toast.deleted"), "success");
            navigate("/app/event-types");
          }}
        />
      )}
      {dupOpen && (
        <DuplicateDialog
          busy={side.busy}
          onClose={() => setDupOpen(false)}
          onConfirm={() => void duplicateNow()}
        />
      )}
    </>
  );
}
