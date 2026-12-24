import "./fonts/fonts.css";
import "./styles.css";
import { type ComponentType, lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { FeedbackWidget } from "./components/FeedbackWidget";
import { ConfirmProvider, ToastProvider } from "./components/ui";
import { LoginPage } from "./pages/Login";
import { PublicEntry } from "./pages/public/PublicEntry";
import { RequireAuth, SessionProvider, useSession } from "./session";

/** Dashboard code loads on demand, so guests on booking pages only download what they need. */
function lazyNamed<K extends string>(
  load: () => Promise<Record<K, ComponentType<object>>>,
  name: K,
) {
  return lazy(async () => ({ default: (await load())[name] }));
}
const AdminPage = lazyNamed(() => import("./pages/app/Admin"), "AdminPage");
const ApiKeysPage = lazyNamed(() => import("./pages/app/ApiKeys"), "ApiKeysPage");
const AvailabilityPage = lazyNamed(() => import("./pages/app/Availability"), "AvailabilityPage");
const BookingsPage = lazyNamed(() => import("./pages/app/Bookings"), "BookingsPage");
const CalendarReviewPage = lazyNamed(
  () => import("./pages/app/CalendarReview"),
  "CalendarReviewPage",
);
const CalendarsPage = lazyNamed(() => import("./pages/app/Calendars"), "CalendarsPage");
const ConnectedAppsPage = lazyNamed(() => import("./pages/app/ConnectedApps"), "ConnectedAppsPage");
const ConnectPage = lazyNamed(() => import("./pages/Connect"), "ConnectPage");
const CompanyPage = lazyNamed(() => import("./pages/app/Company"), "CompanyPage");
const EmbedPage = lazyNamed(() => import("./pages/app/Embed"), "EmbedPage");
const EventTypeEditor = lazyNamed(() => import("./pages/app/EventTypeEditor"), "EventTypeEditor");
const EventTypesPage = lazyNamed(() => import("./pages/app/EventTypes"), "EventTypesPage");
const InsightsPage = lazyNamed(() => import("./pages/app/Insights"), "InsightsPage");
const RoutingFormEditor = lazyNamed(
  () => import("./pages/app/RoutingFormEditor"),
  "RoutingFormEditor",
);
const RoutingFormsPage = lazyNamed(() => import("./pages/app/RoutingForms"), "RoutingFormsPage");
const SecurityPage = lazyNamed(() => import("./pages/app/Security"), "SecurityPage");
const SettingsPage = lazyNamed(() => import("./pages/app/Settings"), "SettingsPage");
const MembersPage = lazyNamed(() => import("./pages/app/Members"), "MembersPage");
const PlanPage = lazyNamed(() => import("./pages/app/Plan"), "PlanPage");
const TeamPage = lazyNamed(() => import("./pages/app/Teams"), "TeamPage");
const TeamsPage = lazyNamed(() => import("./pages/app/Teams"), "TeamsPage");
const WebhooksPage = lazyNamed(() => import("./pages/app/Webhooks"), "WebhooksPage");
const WorkflowsPage = lazyNamed(() => import("./pages/app/Workflows"), "WorkflowsPage");
const Shell = lazyNamed(() => import("./components/Shell"), "Shell");
const SettingsLayout = lazyNamed(() => import("./components/SettingsLayout"), "SettingsLayout");
const OrganisationLayout = lazyNamed(
  () => import("./components/OrganisationLayout"),
  "OrganisationLayout",
);
const AuthenticationPage = lazyNamed(
  () => import("./components/admin/AuthenticationTab"),
  "AuthenticationTab",
);
const OverviewPage = lazyNamed(() => import("./pages/app/Overview"), "OverviewPage");

function Home() {
  const { me } = useSession();
  if (me === undefined) return null;
  return <Navigate to={me ? "/app" : "/login"} replace />;
}

/**
 * Route map. Public pages also exist under /embed/... for iframes: same
 * components with `embedded`, no chrome and a transparent background.
 */
createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <ConfirmProvider>
          <SessionProvider>
            <FeedbackWidget />
            <Suspense fallback={null}>
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/login" element={<LoginPage />} />
                <Route
                  path="/oauth/authorize"
                  element={
                    <RequireAuth>
                      <ConnectPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/app"
                  element={
                    <RequireAuth>
                      <Shell />
                    </RequireAuth>
                  }
                >
                  <Route index element={<OverviewPage />} />
                  <Route path="event-types" element={<EventTypesPage />} />
                  <Route path="event-types/new" element={<EventTypeEditor />} />
                  <Route path="event-types/:id" element={<EventTypeEditor />} />
                  <Route path="bookings" element={<BookingsPage />} />
                  <Route path="availability" element={<AvailabilityPage />} />
                  <Route path="insights" element={<InsightsPage />} />
                  <Route path="routing-forms" element={<RoutingFormsPage />} />
                  <Route path="routing-forms/new" element={<RoutingFormEditor />} />
                  <Route path="routing-forms/:id" element={<RoutingFormEditor />} />
                  <Route path="workflows" element={<WorkflowsPage />} />
                  <Route path="teams" element={<TeamsPage />} />
                  <Route path="teams/:id" element={<TeamPage />} />
                  <Route element={<SettingsLayout />}>
                    <Route path="settings" element={<SettingsPage />} />
                    <Route path="security" element={<SecurityPage />} />
                    <Route path="embed" element={<EmbedPage />} />
                    <Route path="connected-apps" element={<ConnectedAppsPage />} />
                    <Route path="webhooks" element={<WebhooksPage />} />
                    <Route path="api-keys" element={<ApiKeysPage />} />
                  </Route>
                  <Route path="calendars" element={<CalendarsPage />} />
                  <Route path="calendars/review" element={<CalendarReviewPage />} />
                  <Route element={<OrganisationLayout />}>
                    <Route path="company" element={<CompanyPage />} />
                    <Route path="members" element={<MembersPage />} />
                    <Route path="billing" element={<PlanPage />} />
                    <Route path="plan" element={<Navigate to="/app/billing" replace />} />
                    <Route path="authentication" element={<AuthenticationPage />} />
                    <Route path="admin" element={<AdminPage />} />
                  </Route>
                </Route>
                <Route path="/*" element={<PublicEntry />} />
              </Routes>
            </Suspense>
          </SessionProvider>
        </ConfirmProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
