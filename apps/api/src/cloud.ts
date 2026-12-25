import type { BillingInterval, PaymentStatus } from "@marscal/contracts";
import type { Config } from "./config.js";
import type { Queryable } from "./db/pool.js";
import { RetryLater } from "./jobs/queue.js";
import { HttpError } from "./lib/errors.js";
import { imagePath } from "./lib/people.js";

export const MONTHLY_CENTS = 1200;
export const ANNUAL_CENTS = 12000;
export const TRIAL_MEMBERS = 25;
export const cloudPrice = (count: number, interval: BillingInterval) =>
  count * (interval === "year" ? ANNUAL_CENTS : MONTHLY_CENTS);

export interface CloudState {
  billing_interval: BillingInterval;
  revision: number;
  trial_started_at: Date | null;
  trial_ends_at: Date | null;
  personal_host_id: string | null;
  stripe_account: string | null;
  stripe_customer: string | null;
  stripe_order: string | null;
  stripe_checkout: string | null;
  stripe_checkout_expires: Date | null;
  stripe_subscription: string | null;
  stripe_price: string | null;
  stripe_quantity: number | null;
  stripe_status: PaymentStatus | null;
  stripe_paid_until: Date | null;
  stripe_cancel_at_end: boolean;
  /** Granted by the operator to this organisation. */
  team_access_until: Date | null;
}

export function cloudIdentityAllowed(
  config: Pick<Config, "cloud">,
  email: string,
  invited = false,
): boolean {
  if (!config.cloud || config.cloud.shared || invited) return true;
  const value = email.trim().toLowerCase();
  return (
    config.cloud.allowedEmails.includes(value) ||
    config.cloud.allowedDomains.includes(value.split("@")[1] ?? "")
  );
}

export function orderOpen(state: CloudState) {
  return !!state.stripe_status && !["expired", "canceled"].includes(state.stripe_status);
}

export function memberLimit(config: Pick<Config, "cloud">, state: CloudState) {
  if (!config.cloud) return null;
  if (config.cloud.shared) {
    const { status, teamFeatures } = cloudAccess(config, state);
    // A Personal workspace is one person until it moves to Team.
    if (!teamFeatures) return 1;
    // Invitations are emails to strangers. A free trial cannot send them without bound.
    // Opening a checkout is not paying for it.
    if (status === "trial") return Math.min(TRIAL_MEMBERS, config.cloud.hostLimit);
  }
  if (!config.cloud.stripe || !orderOpen(state)) return config.cloud.hostLimit;
  return Math.min(config.cloud.hostLimit, state.stripe_quantity ?? 1);
}

export function cloudAccess(config: Pick<Config, "cloud">, state: CloudState, now = Date.now()) {
  const paid =
    !!config.cloud?.stripe &&
    config.cloud.stripe.account === state.stripe_account &&
    state.stripe_status === "active" &&
    !!state.stripe_paid_until &&
    state.stripe_paid_until.getTime() > now;
  const team =
    paid ||
    (!!state.team_access_until && state.team_access_until.getTime() > now) ||
    (!!config.cloud?.teamAccessUntil && Date.parse(config.cloud.teamAccessUntil) > now);
  const trial =
    !state.stripe_customer && !!state.trial_ends_at && state.trial_ends_at.getTime() > now;
  const status = team
    ? "team"
    : trial
      ? "trial"
      : state.trial_started_at && !state.stripe_customer
        ? "expired"
        : "personal";
  return {
    status,
    teamFeatures: !config.cloud || team || trial,
  } as const;
}

export async function loadCloudState(db: Queryable, lock: "" | "UPDATE" | "SHARE" = "") {
  const { rows } = await db.query<CloudState>(
    `SELECT * FROM cloud_settings WHERE id = true${lock ? ` FOR ${lock}` : ""}`,
  );
  const state = rows[0];
  if (!state) throw new Error("Cloud settings migration missing");
  return state;
}

export interface CloudMember {
  id: string;
  name: string;
  username: string;
  email: string;
  image: string | null;
}

/** Every enabled, admitted person is a member: a bookable host and one paid Team seat. */
export async function activeMembers(
  db: Queryable,
  config: Pick<Config, "cloud">,
): Promise<CloudMember[]> {
  const { rows } = await db.query<
    CloudMember & { invited_at: Date | null; sso_admitted_at: Date | null }
  >(
    `SELECT id, name, username, email, ${imagePath("image_id")} AS image, invited_at, sso_admitted_at FROM users
     WHERE disabled_at IS NULL ORDER BY name, id`,
  );
  return rows
    .filter((u) => cloudIdentityAllowed(config, u.email, !!u.invited_at || !!u.sso_admitted_at))
    .map(({ id, name, username, email, image }) => ({ id, name, username, email, image }));
}

/** Members plus pending invitations: an invitation reserves the seat its acceptance takes. */
export async function seatsInUse(db: Queryable, config: Pick<Config, "cloud">) {
  const members = await activeMembers(db, config);
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM organisation_invitations
     WHERE accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
       AND NOT (email = ANY($1::text[]))`,
    [members.map((m) => m.email)],
  );
  return members.length + (rows[0]?.n ?? 0);
}

/**
 * Runs a change that may add a member, rejecting it when it grows the seats in use beyond
 * the smaller of the deployment and order limits. Lowering a limit keeps existing members.
 */
export async function withinMemberLimit<T>(
  tx: Queryable,
  config: Pick<Config, "cloud">,
  change: () => Promise<T>,
): Promise<T> {
  if (!config.cloud) return change();
  const state = await loadCloudState(tx, "UPDATE");
  const limit = memberLimit(config, state) ?? config.cloud.hostLimit;
  const before = await seatsInUse(tx, config);
  const result = await change();
  const after = await seatsInUse(tx, config);
  if (after > before && after > limit)
    throw new HttpError(
      403,
      "member_limit",
      `This organisation allows ${limit} members. Remove a member or revoke an invitation first`,
    );
  return result;
}

/** Personal and expired plans book only one member: the first administrator to sign in keeps it. */
export async function claimPersonalHost(tx: Queryable, config: Pick<Config, "cloud">, id: string) {
  if (!config.cloud) return;
  await tx.query(
    `UPDATE cloud_settings SET personal_host_id = $1, revision = revision + 1
     WHERE id = true AND personal_host_id IS NULL
       AND EXISTS (SELECT 1 FROM users WHERE id = $1 AND is_admin AND disabled_at IS NULL)`,
    [id],
  );
}

/**
 * On the shared service anyone can open a workspace, and booking emails go to addresses
 * typed by strangers. A daily allowance keeps one workspace from spending the sending
 * reputation of all. A job over the allowance waits an hour and tries again.
 */
export async function requireEmailAllowance(db: Queryable, config: Pick<Config, "cloud">) {
  if (!config.cloud?.shared) return;
  const access = cloudAccess(config, await loadCloudState(db));
  const limit = access.status === "team" ? 2000 : access.status === "trial" ? 300 : 100;
  const { rows } = await db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM jobs WHERE kind IN ('email.send', 'booking.link_email') AND done_at > now() - interval '1 day'",
  );
  if ((rows[0]?.n ?? 0) >= limit)
    throw new RetryLater(`Daily allowance of ${limit} emails reached`, 3600);
}

export async function requireCloudTeam(db: Queryable, config: Config) {
  if (config.cloud && !cloudAccess(config, await loadCloudState(db)).teamFeatures)
    throw new HttpError(
      403,
      "team_plan_required",
      "Start a Team trial or contact your administrator to enable Team access",
    );
}
