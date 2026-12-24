import { publicPath, slugify } from "@marscal/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ApiError, api } from "../../api";
import { OwnerSelect } from "../../components/automation/OwnerSelect";
import { QuestionBuilder } from "../../components/forms/QuestionBuilder";
import { Icon } from "../../components/icons";
import { DeleteFormDialog } from "../../components/routing/DeleteFormDialog";
import { FormPreview } from "../../components/routing/FormPreview";
import {
  draftFromForm,
  type FormDraft,
  type Problem,
  type Tab,
  toInput,
  validate,
} from "../../components/routing/model";
import {
  ResponseInspector,
  ResponsesView,
  useResponses,
} from "../../components/routing/ResponsesTable";
import { ProblemList, RoutesEditor } from "../../components/routing/RouteEditor";
import { TryGuest } from "../../components/routing/TryGuest";
import { apiErrorText, SLUG_RE, useManagedTeams } from "../../components/teams/util";
import {
  Alert,
  buttonClass,
  CommandBar,
  CopyButton,
  Empty,
  ErrorNote,
  Field,
  Input,
  InspectorLayout,
  PageChrome,
  PageHead,
  type SaveState,
  Section,
  Skeleton,
  Tabs,
  useAction,
  useLoad,
  useToast,
  useUnsavedWarning,
} from "../../components/ui";
import { plural, useT } from "../../i18n";
import { useMe } from "../../session";
import "../../components/routing/routing.css";

const FORM_ERRORS = {
  slug_taken: "forms.error.slugTaken",
  unknown_field: "forms.error.unknownField",
  invalid_route_target: "forms.error.invalidTarget",
};

/** A form id that cannot be opened: unknown, malformed or someone else's. */
function isMissing(err: unknown): boolean {
  return err instanceof ApiError && [400, 403, 404].includes(err.status);
}

function EditorSkeleton() {
  return (
    <div className="page" aria-busy="true">
      <div className="stack-sm rf-skel-head">
        <Skeleton height={28} width={280} />
        <Skeleton height={14} width={360} />
      </div>
      <div className="rf-skel-tabs">
        <Skeleton height={16} width={60} />
        <Skeleton height={16} width={70} />
        <Skeleton height={16} width={90} />
      </div>
      <div className="rf-split">
        <div className="stack-lg">
          {[0, 1, 2].map((i) => (
            <div key={i} className="stack-sm">
              <Skeleton height={14} width={120} />
              <Skeleton height={36} />
            </div>
          ))}
        </div>
        <Skeleton height={320} radius={12} />
      </div>
    </div>
  );
}

export function RoutingFormEditor() {
  const { id } = useParams();
  const isNew = !id;
  const t = useT();
  const me = useMe();
  const toast = useToast();
  const navigate = useNavigate();
  const managedTeams = useManagedTeams();
  const [params, setParams] = useSearchParams();
  const formLoad = useLoad(() => (id ? api.routingForm(id) : Promise.resolve(undefined)), [id]);
  const events = useLoad(() => api.eventTypes());
  const existing = id && formLoad.data?.id === id ? formLoad.data : undefined;

  const requested = params.get("tab");
  const tab: Tab =
    requested === "routing"
      ? "routing"
      : requested === "responses" && !isNew
        ? "responses"
        : "form";
  const openId = tab === "responses" ? params.get("open") : null;
  const setTab = useCallback(
    (next: Tab) =>
      setParams(
        (p) => {
          const out = new URLSearchParams(p);
          if (next === "form") out.delete("tab");
          else out.set("tab", next);
          out.delete("open");
          return out;
        },
        { replace: true },
      ),
    [setParams],
  );
  const setOpen = useCallback(
    (responseId: string | null) =>
      setParams(
        (p) => {
          const out = new URLSearchParams(p);
          if (responseId) out.set("open", responseId);
          else out.delete("open");
          return out;
        },
        { replace: true },
      ),
    [setParams],
  );

  const blank = useMemo<FormDraft>(
    () => ({
      name: "",
      slug: "",
      description: "",
      teamId: null,
      fields: [],
      routes: [],
      fallback: { type: "message", message: t("forms.defaultFallback") },
    }),
    [t],
  );
  const initial = useMemo(
    () => (existing ? draftFromForm(existing) : isNew ? blank : null),
    [existing, isNew, blank],
  );
  const [draft, setDraft] = useState<FormDraft | null>(initial);
  const [slugEdited, setSlugEdited] = useState(!isNew);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [matched, setMatched] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [responsesWanted, setResponsesWanted] = useState(tab === "responses");
  const { busy, error, run, setError } = useAction();
  const eventTypes = events.data ?? [];
  const eventsPending = events.data ? false : events.error ? ("failed" as const) : true;
  const responses = useResponses(existing?.id, responsesWanted, eventTypes, openId);

  // Load (or reload after saving) the stored form into the editor.
  useEffect(() => {
    if (existing) {
      setDraft(draftFromForm(existing));
      setSlugEdited(true);
    }
  }, [existing]);
  useEffect(() => {
    if (isNew) {
      setDraft(blank);
      setSlugEdited(false);
      setProblems([]);
    }
  }, [isNew, blank]);
  useEffect(() => {
    if (tab === "responses") setResponsesWanted(true);
  }, [tab]);

  const dirty = useMemo(() => {
    if (!draft || !initial) return false;
    return (
      JSON.stringify(toInput(draft, false)) !== JSON.stringify(toInput(initial, false)) ||
      draft.teamId !== initial.teamId
    );
  }, [draft, initial]);
  // CommandBar warns only in its "dirty" state; this also covers edits shown as "error".
  useUnsavedWarning(dirty);

  const listCrumb = { label: t("nav.routingForms"), to: "/app/routing-forms" };
  const crumbs = [
    listCrumb,
    { label: isNew ? t("forms.new") : (existing?.name ?? draft?.name ?? t("forms.untitled")) },
  ];

  if (id && !existing && formLoad.error) {
    const missing = isMissing(formLoad.error);
    return (
      <>
        <PageChrome
          crumbs={missing ? [listCrumb, { label: t("forms.notFoundCrumb") }] : [listCrumb]}
        />
        {missing ? (
          <div className="card">
            <Empty
              icon="route"
              title={t("forms.notFound")}
              action={
                <Link to="/app/routing-forms" className={buttonClass()}>
                  <Icon name="arrowLeft" size={16} />
                  {t("forms.backToList")}
                </Link>
              }
            >
              {t("forms.notFoundBody")}
            </Empty>
          </div>
        ) : (
          <ErrorNote
            title={t("forms.formLoadError")}
            error={formLoad.error}
            onRetry={formLoad.reload}
          />
        )}
      </>
    );
  }
  if ((id && !existing) || !draft) {
    return (
      <>
        <PageChrome
          width="full"
          title={t("nav.routingForms")}
          crumbs={[listCrumb, { label: <Skeleton height={12} width={120} /> }]}
        />
        <EditorSkeleton />
      </>
    );
  }

  const set = (patch: Partial<FormDraft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const formPublicPath = existing
    ? publicPath(me.organisationSlug, `/forms/${existing.slug}`)
    : null;
  const publicUrl = formPublicPath ? `${window.location.origin}${formPublicPath}` : "";
  const slugTaken = error instanceof ApiError && error.code === "slug_taken";

  const save = async () => {
    const found = validate(t, draft);
    setProblems(found);
    if (found.length) {
      const first = found[0];
      if (first && first.tab !== tab) setTab(first.tab);
      return;
    }
    const body = toInput(draft, isNew);
    const saved = await run(() =>
      id ? api.updateRoutingForm(id, body) : api.createRoutingForm(body),
    );
    if (!saved) {
      if (tab !== "form") setTab("form");
      return;
    }
    toast(isNew ? t("forms.created", { name: saved.name }) : t("forms.saved"), "success");
    if (isNew) navigate(`/app/routing-forms/${saved.id}`, { replace: true });
    else formLoad.setData(saved);
  };
  const discard = () => {
    if (initial) setDraft(initial);
    setProblems([]);
    setError(undefined);
  };

  const current = validate(t, draft);
  const visibleProblems = problems.filter((p) => current.some((q) => q.message === p.message));
  const byTarget: Record<string, string[]> = {};
  for (const p of visibleProblems) {
    const list = byTarget[p.target] ?? [];
    list.push(p.message);
    byTarget[p.target] = list;
  }
  const issues = visibleProblems.length;
  // Problems on the open tab show inline; the banner lists the ones elsewhere.
  const elsewhere = visibleProblems.filter((p) => p.tab !== tab);
  const state: SaveState = busy
    ? "saving"
    : (error || issues) && (dirty || isNew)
      ? "error"
      : isNew
        ? "new"
        : dirty
          ? "dirty"
          : "saved";

  const slugError =
    byTarget.slug?.[0] ??
    (slugTaken ? t("forms.error.slugTaken") : undefined) ??
    (draft.slug && !SLUG_RE.test(draft.slug) ? t("forms.validate.slug") : undefined);
  const slugChanged = !!existing && draft.slug !== existing.slug;
  const teamLabel = existing?.teamId
    ? (me.teams.find((team) => team.id === existing.teamId)?.name ?? t("forms.team"))
    : null;

  const inspector =
    tab === "responses" && responses.selected ? (
      <ResponseInspector state={responses} fields={draft.fields} onOpen={setOpen} />
    ) : undefined;

  return (
    <>
      <PageChrome
        width="full"
        crumbs={crumbs}
        title={isNew ? t("forms.new") : existing?.name}
        actions={
          <CommandBar
            state={state}
            onSave={() => void save()}
            onDiscard={isNew ? undefined : discard}
            saveLabel={isNew ? t("forms.create") : undefined}
            message={issues ? plural(t, "forms.validate.issues", issues) : undefined}
            menu={
              existing
                ? [
                    {
                      label: t("forms.delete.confirm"),
                      icon: "trash",
                      danger: true,
                      onSelect: () => setDeleting(true),
                    },
                  ]
                : undefined
            }
          />
        }
      />
      <InspectorLayout inspector={inspector} onDismiss={() => setOpen(null)}>
        <div className="page rf-editor">
          <PageHead
            compact
            title={
              isNew ? draft.name.trim() || t("forms.new") : draft.name.trim() || existing?.name
            }
            lead={isNew ? t("forms.newSubtitle") : undefined}
            meta={
              formPublicPath ? (
                <div className="rf-meta">
                  <Icon name="globe" size={14} />
                  <a
                    href={formPublicPath}
                    target="_blank"
                    rel="noreferrer"
                    className="mono truncate"
                  >
                    {`${window.location.host}${formPublicPath}`}
                  </a>
                  <span aria-hidden="true" className="rf-meta-sep">
                    ·
                  </span>
                  <span className="nowrap">
                    {teamLabel ? t("forms.teamForm", { team: teamLabel }) : t("forms.personalForm")}
                  </span>
                </div>
              ) : undefined
            }
            actions={
              formPublicPath ? (
                <>
                  <CopyButton text={publicUrl} label={t("action.copyLink")} size="md" />
                  <a
                    href={formPublicPath}
                    target="_blank"
                    rel="noreferrer"
                    className={buttonClass()}
                  >
                    <Icon name="external" size={16} />
                    {t("forms.openForm")}
                  </a>
                </>
              ) : undefined
            }
          />

          {(error && !slugTaken) || elsewhere.length > 0 ? (
            <div className="stack rf-alerts">
              {error && !slugTaken ? (
                <Alert tone="danger" title={t("state.saveFailed")}>
                  {apiErrorText(t, error, FORM_ERRORS)}
                </Alert>
              ) : null}
              {elsewhere.length > 0 && (
                <Alert tone="danger" title={t("forms.validate.title")}>
                  <ul className="rf-problem-links">
                    {elsewhere.map((p) => (
                      <li key={p.message}>
                        <button type="button" className="link-btn" onClick={() => setTab(p.tab)}>
                          {p.message}
                        </button>
                      </li>
                    ))}
                  </ul>
                </Alert>
              )}
            </div>
          ) : null}

          <Tabs<Tab>
            value={tab}
            onChange={setTab}
            label={t("forms.tabsLabel")}
            tabs={[
              { value: "form", label: t("forms.tab.form"), count: draft.fields.length },
              { value: "routing", label: t("forms.tab.routing"), count: draft.routes.length },
              ...(existing
                ? [
                    {
                      value: "responses" as const,
                      label: t("forms.tab.responses"),
                      count: Math.max(responses.data?.length ?? 0, existing.responseCount),
                    },
                  ]
                : []),
            ]}
          />

          {tab === "form" && (
            <div className="rf-split">
              <div className="rf-main">
                <Section
                  title={t("forms.details.title")}
                  description={t("forms.details.description")}
                >
                  <div className="stack">
                    {isNew && managedTeams.length > 0 && (
                      <OwnerSelect
                        value={draft.teamId}
                        teams={managedTeams}
                        hint={t("forms.field.ownerHint")}
                        onChange={(teamId) => set({ teamId })}
                      />
                    )}
                    <Field label={t("forms.field.name")} error={byTarget.name?.[0]}>
                      <Input
                        value={draft.name}
                        maxLength={120}
                        placeholder={t("forms.field.namePlaceholder")}
                        onChange={(e) =>
                          set(
                            slugEdited
                              ? { name: e.target.value }
                              : { name: e.target.value, slug: slugify(e.target.value) },
                          )
                        }
                      />
                    </Field>
                    <Field
                      label={t("forms.field.slug")}
                      error={slugError}
                      hint={
                        slugChanged ? (
                          <span className="rf-warn">
                            <Icon name="alert" size={14} />
                            {t("forms.field.slugChanged")}
                          </span>
                        ) : (
                          t("forms.field.slugHint")
                        )
                      }
                    >
                      <Input
                        className="rf-slug"
                        prefix={`${window.location.host}${publicPath(me.organisationSlug, "/forms/")}`}
                        value={draft.slug}
                        maxLength={63}
                        invalid={!!slugError}
                        onChange={(e) => {
                          setSlugEdited(true);
                          if (slugTaken) setError(undefined);
                          set({ slug: e.target.value.toLowerCase() });
                        }}
                      />
                    </Field>
                    <Field
                      label={t("forms.field.description")}
                      optional
                      hint={t("forms.field.descriptionHint")}
                    >
                      <textarea
                        value={draft.description}
                        rows={3}
                        maxLength={2000}
                        onChange={(e) => set({ description: e.target.value })}
                      />
                    </Field>
                  </div>
                </Section>
                <Section
                  title={t("forms.fields.title")}
                  description={t("forms.fields.description")}
                >
                  <div className="stack">
                    <ProblemList messages={byTarget.fields ?? []} />
                    <QuestionBuilder value={draft.fields} onChange={(fields) => set({ fields })} />
                  </div>
                </Section>
              </div>
              <FormPreview
                name={draft.name}
                description={draft.description}
                fields={draft.fields}
              />
            </div>
          )}

          {tab === "routing" && (
            <div className="rf-split try">
              <RoutesEditor
                fields={draft.fields}
                routes={draft.routes}
                onChange={(routes) => set({ routes })}
                fallback={draft.fallback}
                onFallback={(fallback) => set({ fallback })}
                eventTypes={eventTypes}
                eventsError={events.error}
                onRetryEvents={events.reload}
                eventsPending={eventsPending}
                matched={matched}
                problems={byTarget}
                onGoToQuestions={() => setTab("form")}
              />
              <TryGuest
                fields={draft.fields}
                routes={draft.routes}
                fallback={draft.fallback}
                eventTypes={eventTypes}
                eventsPending={eventsPending}
                onMatch={setMatched}
              />
            </div>
          )}

          {tab === "responses" && existing && (
            <ResponsesView
              state={responses}
              fields={draft.fields}
              publicUrl={publicUrl}
              total={existing.responseCount}
              onOpen={setOpen}
            />
          )}
        </div>
      </InspectorLayout>
      {deleting && existing && (
        <DeleteFormDialog
          form={existing}
          onClose={() => setDeleting(false)}
          onReview={
            tab === "responses"
              ? undefined
              : () => {
                  setDeleting(false);
                  setTab("responses");
                }
          }
          onDeleted={() => {
            toast(t("forms.deleted"), "success");
            navigate("/app/routing-forms", { replace: true });
          }}
        />
      )}
    </>
  );
}
