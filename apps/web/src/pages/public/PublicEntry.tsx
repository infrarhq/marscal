import { parsePublicPath } from "@marscal/contracts";
import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { ApiError } from "../../api";
import { PublicProblem, PublicShell } from "../../components/public/PublicLayout";
import { Spinner } from "../../components/ui";
import { useSession } from "../../session";
import { BookingPage } from "./BookingPage";
import { ManageBookingPage } from "./ManageBooking";
import { ProfilePage } from "./Profile";
import { RoutingFormPublicPage } from "./RoutingFormPublic";
import "./public-pages.css";

/** Quiet wait before the spinner shows, so a fast answer never flashes it. */
const SPINNER_DELAY_MS = 400;

/**
 * Every public address (profiles, booking pages, routing forms, manage links,
 * and their `/embed` twins) resolves here, once the instance has told us its
 * booking namespace.
 */
export function PublicEntry() {
  const { pathname } = useLocation();
  const { config, configError, reloadConfig } = useSession();
  const embedded = pathname === "/embed" || pathname.startsWith("/embed/");

  if (!config) {
    return (
      <PublicShell embedded={embedded} narrow align="center">
        {configError ? (
          <PublicProblem error={new ApiError(503, "unavailable", "")} onRetry={reloadConfig} />
        ) : (
          <EntryWait />
        )}
      </PublicShell>
    );
  }

  const address = parsePublicPath(pathname, config.organisationSlug);
  if (!address)
    return (
      <PublicShell embedded={embedded} narrow>
        <PublicProblem error={new ApiError(404, "not_found", "Not found")} />
      </PublicShell>
    );
  if (address.kind === "booking")
    return <ManageBookingPage uid={address.uid} embedded={address.embedded} />;
  if (address.kind === "form")
    return <RoutingFormPublicPage slug={address.slug} embedded={address.embedded} />;
  if (address.event)
    return (
      <BookingPage
        kind={address.kind}
        slug={address.slug}
        eventSlug={address.event}
        embedded={address.embedded}
      />
    );
  return <ProfilePage kind={address.kind} slug={address.slug} embedded={address.embedded} />;
}

/** Holds the page's place while the namespace loads; the spinner only after a beat. */
function EntryWait() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShow(true), SPINNER_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="pp-entry-wait" aria-busy="true">
      {show && <Spinner />}
    </div>
  );
}
