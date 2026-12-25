import type { PublicEventSummary, PublicProfile } from "@marscal/contracts";
import { Link } from "react-router";
import { api } from "../../api";
import { Icon } from "../../components/icons";
import {
  OutOfOfficeBanner,
  PublicFooter,
  PublicProblem,
  PublicShell,
  publicHref,
  useDocumentTitle,
} from "../../components/public/PublicLayout";
import { Avatar, Empty, Skeleton, useLoad } from "../../components/ui";
import { plural, useT } from "../../i18n";
import { formatDuration } from "../../lib/time";
import { useSession } from "../../session";
import "./public-pages.css";

export function ProfilePage({
  kind,
  embedded,
  slug,
}: {
  kind: "user" | "team";
  embedded?: boolean;
  slug: string;
}) {
  const organisation = useSession().config?.organisationSlug || undefined;
  const { data, error, reload } = useLoad(
    () => (kind === "user" ? api.publicUser(slug) : api.publicTeam(slug, organisation)),
    [kind, slug, organisation],
  );
  useDocumentTitle(data?.name);

  return (
    <PublicShell
      embedded={embedded}
      narrow
      brand={data}
      footer={
        data ? (
          <PublicFooter
            organizationName={data.organizationName}
            bookingFooter={data.bookingFooter}
          />
        ) : undefined
      }
    >
      {error && !data ? (
        <PublicProblem error={error} onRetry={reload} />
      ) : !data ? (
        <ProfileSkeleton embedded={embedded} />
      ) : (
        <ProfileBody profile={data} embedded={embedded} />
      )}
    </PublicShell>
  );
}

function ProfileBody({ profile, embedded }: { profile: PublicProfile; embedded?: boolean }) {
  const t = useT();
  const bio = profile.description.trim();
  const org = profile.organizationName.trim();
  const caption =
    profile.kind === "team" ? [t("pp.profile.team"), org].filter(Boolean).join(" · ") : org;
  const count = profile.eventTypes.length;

  return (
    <div className={`pp-profile pub-fade${embedded ? " is-embedded" : ""}`}>
      <header className="pp-identity">
        <Avatar name={profile.name} image={profile.image} size={embedded ? "lg" : "xl"} />
        <div className="pp-identity-text">
          <h1 className="pp-identity-name">{profile.name}</h1>
          {caption && <p className="pp-identity-caption">{caption}</p>}
        </div>
      </header>
      {bio && <p className="pp-bio">{bio}</p>}

      {profile.outOfOffice && (
        <OutOfOfficeBanner notice={profile.outOfOffice} name={profile.name} embedded={embedded} />
      )}

      <section className="pp-ways" aria-labelledby="pp-ways-title">
        <div className="pp-section-head">
          <h2 id="pp-ways-title" className="overline">
            {t("pp.profile.events")}
          </h2>
          {count > 0 && <span>{plural(t, "pp.profile.count", count)}</span>}
        </div>
        {count === 0 ? (
          <div className="pp-empty-card">
            <Empty icon="calendar" title={t("pp.profile.emptyTitle")}>
              {t("pp.profile.empty")}
            </Empty>
          </div>
        ) : (
          <ul className="pp-events">
            {profile.eventTypes.map((ev) => (
              <li key={ev.slug}>
                <EventCard event={ev} embedded={embedded} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function EventCard({ event: ev, embedded }: { event: PublicEventSummary; embedded?: boolean }) {
  const t = useT();
  const durations = [...new Set([ev.durationMinutes, ...ev.durationOptions])].sort((a, b) => a - b);
  const description = ev.description.trim();
  return (
    <Link to={publicHref(ev.bookingPath, embedded)} className="pp-event">
      <span
        className="pp-event-tab"
        style={ev.color ? { background: ev.color } : undefined}
        aria-hidden="true"
      />
      <span className="pp-event-body">
        <span className="pp-event-title">{ev.title}</span>
        {description && <span className="pp-event-desc">{description}</span>}
      </span>
      <span className="pp-event-durations">
        <span className="pp-event-figures">
          {durations.map((d) => formatDuration(t, d)).join(" · ")}
        </span>
      </span>
      <Icon name="chevronRight" className="pp-event-go" />
    </Link>
  );
}

function ProfileSkeleton({ embedded }: { embedded?: boolean }) {
  return (
    <div className={`pp-profile${embedded ? " is-embedded" : ""}`} aria-busy="true">
      <div className="pp-identity">
        <Skeleton height={embedded ? 40 : 64} width={embedded ? 40 : 64} radius="50%" />
        <div className="pp-identity-text">
          <Skeleton height={32} width={220} radius={8} />
          <Skeleton height={14} width={120} />
        </div>
      </div>
      <div className="pp-bio">
        <Skeleton height={16} width="90%" />
      </div>
      <div className="pp-ways">
        <div className="pp-section-head">
          <Skeleton height={12} width={100} />
        </div>
        <ul className="pp-events">
          {[0, 1, 2, 3].map((i) => (
            <li key={i}>
              <div className="pp-event">
                <span className="pp-event-tab" />
                <span className="pp-event-body">
                  <Skeleton height={18} width="40%" />
                  <Skeleton height={14} width="70%" />
                </span>
                <span className="pp-event-durations">
                  <Skeleton height={20} width={48} />
                </span>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
