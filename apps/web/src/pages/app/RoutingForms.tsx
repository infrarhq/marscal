import type { RoutingForm } from "@marscal/contracts";
import { publicPath } from "@marscal/contracts";
import { type ReactNode, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api } from "../../api";
import { Icon } from "../../components/icons";
import { DeleteFormDialog } from "../../components/routing/DeleteFormDialog";
import {
  Badge,
  Button,
  buttonClass,
  CopyButton,
  Empty,
  ErrorNote,
  OverflowMenu,
  PageChrome,
  PageHead,
  RefetchLine,
  SearchInput,
  Segmented,
  Skeleton,
  useLoad,
  useToast,
} from "../../components/ui";
import { plural, useT } from "../../i18n";
import { useMe } from "../../session";
import "../../components/routing/routing.css";

const editorPath = (form: RoutingForm, tab?: string) =>
  `/app/routing-forms/${form.id}${tab ? `?tab=${tab}` : ""}`;

export function RoutingFormsPage() {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const me = useMe();
  const { data, error, loading, reload, setData } = useLoad(() => api.routingForms());
  const [query, setQuery] = useState("");
  const [owner, setOwner] = useState("all");
  const [deleting, setDeleting] = useState<RoutingForm | null>(null);

  const teamName = (id: string) => me.teams.find((team) => team.id === id)?.name ?? t("forms.team");
  const owners = useMemo(() => {
    const list = data ?? [];
    const teams = [...new Set(list.map((f) => f.teamId).filter((id): id is string => !!id))];
    const options = [{ value: "all", label: t("forms.list.all") }];
    if (list.some((f) => !f.teamId))
      options.push({ value: "personal", label: t("forms.personal") });
    for (const id of teams)
      options.push({
        value: id,
        label: me.teams.find((team) => team.id === id)?.name ?? t("forms.team"),
      });
    return options;
  }, [data, me.teams, t]);

  // A team filter whose last form was deleted falls back to All.
  const ownerFilter = owners.some((o) => o.value === owner) ? owner : "all";
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data ?? []).filter((f) => {
      if (ownerFilter === "personal" && f.teamId) return false;
      if (ownerFilter !== "all" && ownerFilter !== "personal" && f.teamId !== ownerFilter)
        return false;
      return !q || f.name.toLowerCase().includes(q) || f.slug.includes(q);
    });
  }, [data, ownerFilter, query]);

  const newButton = (
    <Link to="/app/routing-forms/new" className={buttonClass({ variant: "primary" })}>
      <Icon name="plus" size={16} />
      {t("forms.new")}
    </Link>
  );

  let body: ReactNode;
  if (error && !data) {
    body = <ErrorNote title={t("forms.loadError")} error={error} onRetry={reload} />;
  } else if (!data) {
    body = (
      <div className="card rf-table" aria-busy="true">
        <div className="rf-table-row head" aria-hidden="true">
          <span>{t("forms.list.form")}</span>
          <span className="num">{t("forms.list.questions")}</span>
          <span className="num">{t("forms.list.routes")}</span>
          <span className="num">{t("forms.list.responses")}</span>
          <span />
        </div>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="rf-table-row">
            <div className="rf-form-cell">
              <Skeleton height={32} width={32} radius={8} />
              <div className="stack-sm grow">
                <Skeleton height={14} width={180} />
                <Skeleton height={12} width={240} />
              </div>
            </div>
            <span className="rf-col-figure rf-skel-num">
              <Skeleton height={18} width={20} />
            </span>
            <span className="rf-col-figure rf-skel-num">
              <Skeleton height={18} width={20} />
            </span>
            <span className="rf-col-figure rf-skel-num">
              <Skeleton height={18} width={28} />
            </span>
            <span className="rf-row-actions">
              <Skeleton height={28} width={96} />
            </span>
          </div>
        ))}
      </div>
    );
  } else if (data.length === 0) {
    body = (
      <div className="card">
        <Empty icon="route" title={t("forms.empty.title")} action={newButton}>
          <p>{t("forms.empty.body")}</p>
          <ol className="rf-steps">
            <li>
              <span className="rf-step-n">1</span>
              {t("forms.empty.step1")}
            </li>
            <li>
              <span className="rf-step-n">2</span>
              {t("forms.empty.step2")}
            </li>
            <li>
              <span className="rf-step-n">3</span>
              {t("forms.empty.step3")}
            </li>
          </ol>
        </Empty>
      </div>
    );
  } else {
    body = (
      <div className="stack">
        {data.length > 1 && (
          <div className="rf-toolbar">
            <SearchInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("forms.list.search")}
              aria-label={t("forms.list.search")}
              className="rf-search"
            />
            {owners.length > 2 && (
              <Segmented
                size="sm"
                value={ownerFilter}
                onChange={setOwner}
                label={t("forms.list.owner")}
                options={owners}
              />
            )}
            <span className="grow" />
            <span className="muted small nowrap">
              {plural(t, "forms.list.count", shown.length)}
            </span>
          </div>
        )}
        {error ? <ErrorNote title={t("forms.loadError")} error={error} onRetry={reload} /> : null}
        {shown.length === 0 ? (
          <div className="card">
            <Empty
              kind="filtered"
              title={
                query.trim()
                  ? t("forms.list.noMatch", { query: query.trim() })
                  : t("forms.list.noOwnerMatch")
              }
              action={
                <Button
                  size="sm"
                  onClick={() => {
                    setQuery("");
                    setOwner("all");
                  }}
                >
                  {t("forms.list.clear")}
                </Button>
              }
            />
          </div>
        ) : (
          <div className="card rf-table">
            <RefetchLine active={loading} />
            <div className="rf-table-row head" aria-hidden="true">
              <span>{t("forms.list.form")}</span>
              <span className="num">{t("forms.list.questions")}</span>
              <span className="num">{t("forms.list.routes")}</span>
              <span className="num">{t("forms.list.responses")}</span>
              <span />
            </div>
            <ul className="rf-table-list">
              {shown.map((form) => {
                const path = publicPath(me.organisationSlug, `/forms/${form.slug}`);
                const url = `${window.location.origin}${path}`;
                return (
                  <li key={form.id} className="rf-table-row">
                    <div className="rf-form-cell">
                      <span className="icon-tile">
                        <Icon name="route" size={16} />
                      </span>
                      <div className="rf-form-text">
                        <span className="rf-form-name">
                          <Link to={editorPath(form)} className="rf-stretch rf-name-link">
                            {form.name}
                          </Link>
                          {form.teamId && <Badge>{teamName(form.teamId)}</Badge>}
                        </span>
                        <span className="rf-url mono">
                          <span className="rf-url-host">{window.location.host}</span>
                          {path}
                        </span>
                        <span className="rf-form-meta">
                          <span className="rf-meta-list">
                            <span>{plural(t, "forms.fieldCount", form.fields.length)}</span>
                            <span>{plural(t, "forms.routeCount", form.routes.length)}</span>
                            <span>{plural(t, "forms.responseCount", form.responseCount)}</span>
                          </span>
                        </span>
                      </div>
                    </div>
                    <span className="num figure-m rf-col-figure">
                      <span className="sr-only">{t("forms.list.questions")}: </span>
                      {form.fields.length}
                    </span>
                    <span className="num figure-m rf-col-figure">
                      <span className="sr-only">{t("forms.list.routes")}: </span>
                      {form.routes.length}
                    </span>
                    <span className="num rf-col-figure">
                      {form.responseCount > 0 ? (
                        <Link
                          to={editorPath(form, "responses")}
                          className="rf-responses-link figure-m"
                          aria-label={plural(t, "forms.list.viewResponses", form.responseCount)}
                        >
                          {form.responseCount}
                        </Link>
                      ) : (
                        <span className="figure-m muted">
                          <span className="sr-only">{t("forms.list.responses")}: </span>0
                        </span>
                      )}
                    </span>
                    <span className="rf-row-actions">
                      <CopyButton
                        text={url}
                        label={t("action.copyLink")}
                        className={`${buttonClass({ variant: "ghost", size: "sm" })} rf-copy-wide`}
                      />
                      <CopyButton
                        text={url}
                        iconOnly
                        label={t("action.copyLink")}
                        className={`${buttonClass({ variant: "ghost", size: "sm", iconOnly: true })} rf-copy-narrow`}
                      />
                      <OverflowMenu
                        label={t("forms.list.actions", { name: form.name })}
                        items={[
                          {
                            label: t("action.edit"),
                            icon: "edit",
                            onSelect: () => navigate(editorPath(form)),
                          },
                          {
                            label: t("forms.list.viewResponsesMenu"),
                            icon: "list",
                            onSelect: () => navigate(editorPath(form, "responses")),
                          },
                          {
                            label: t("forms.openPublic"),
                            icon: "external",
                            onSelect: () => window.open(path, "_blank", "noopener"),
                          },
                          {
                            label: t("forms.delete.confirm"),
                            icon: "trash",
                            danger: true,
                            divider: true,
                            onSelect: () => setDeleting(form),
                          },
                        ]}
                      />
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <PageChrome actions={newButton} />
      <PageHead title={t("nav.routingForms")} lead={t("forms.subtitle")} />
      {body}
      {deleting && (
        <DeleteFormDialog
          form={deleting}
          onClose={() => setDeleting(null)}
          onReview={() => navigate(editorPath(deleting, "responses"))}
          onDeleted={() => {
            const id = deleting.id;
            setDeleting(null);
            setData((list) => list?.filter((x) => x.id !== id));
            toast(t("forms.deleted"), "success");
          }}
        />
      )}
    </>
  );
}
