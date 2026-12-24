import { CloudBilling, CloudOverview } from "@marscal/contracts";
import type { AppDeps, TypedApp } from "../app.js";
import { requireAdmin } from "../auth/guard.js";
import {
  ANNUAL_CENTS,
  activeMembers,
  cloudAccess,
  cloudPrice,
  loadCloudState,
  MONTHLY_CENTS,
  memberLimit,
  orderOpen,
  seatsInUse,
} from "../cloud.js";
import { withTx } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { conflict, forbidden, notFound } from "../lib/errors.js";

export async function cloudRoutes(app: TypedApp, { db, config }: AppDeps) {
  const enabled = () => {
    if (!config.cloud) throw notFound("Cloud plan management");
  };
  async function overview(): Promise<CloudOverview> {
    const state = await loadCloudState(db);
    const access = cloudAccess(config, state);
    const members = await activeMembers(db, config);
    const seats = await seatsInUse(db, config);
    const quantity = config.cloud?.stripe && orderOpen(state) ? state.stripe_quantity : null;
    return {
      deployment: config.cloud ? "cloud" : "self_hosted",
      ...access,
      memberLimit: memberLimit(config, state),
      billingInterval: state.billing_interval,
      trialEndsAt: state.trial_ends_at?.toISOString() ?? null,
      canStartTrial:
        !!config.cloud &&
        !state.trial_started_at &&
        !state.stripe_customer &&
        !orderOpen(state) &&
        access.status !== "team",
      revision: state.revision,
      members: members.map((u) => ({
        ...u,
        bookable: !config.cloud || access.teamFeatures || u.id === state.personal_host_id,
      })),
      memberCount: members.length,
      pendingInvitations: seats - members.length,
      monthlyUnitCents: MONTHLY_CENTS,
      annualUnitCents: ANNUAL_CENTS,
      totalCents: cloudPrice(
        quantity ?? (config.cloud?.stripe ? seats : members.length),
        state.billing_interval,
      ),
      currency: "EUR",
      paymentsConnected: !!config.cloud?.stripe,
      ...(config.cloud?.stripe
        ? {
            payments: {
              test: !config.cloud.stripe.live,
              status: state.stripe_status,
              quantity,
              maxQuantity: config.cloud.hostLimit,
              paidUntil: state.stripe_paid_until?.toISOString() ?? null,
              cancelAtEnd: state.stripe_cancel_at_end,
              portalAvailable: !!state.stripe_customer,
            },
          }
        : {}),
    };
  }
  app.get("/api/cloud", { schema: { response: { 200: CloudOverview } } }, async (req) => {
    requireAdmin(req);
    return overview();
  });
  app.post("/api/cloud/trial", { schema: { response: { 200: CloudOverview } } }, async (req) => {
    enabled();
    const actor = requireAdmin(req);
    if (actor.viaApiKey) throw forbidden("Start the trial from the web app");
    await withTx(db, async (tx) => {
      const state = await loadCloudState(tx, "UPDATE");
      if (
        state.trial_started_at ||
        state.stripe_customer ||
        orderOpen(state) ||
        cloudAccess(config, state).status === "team"
      )
        throw conflict("trial_unavailable", "The Team trial is only available once");
      await tx.query(
        "UPDATE cloud_settings SET trial_started_at = now(), trial_ends_at = now() + interval '14 days', revision = revision + 1 WHERE id = true",
      );
      await audit(tx, req, "cloud.trial.start", { type: "cloud", id: "instance" });
    });
    return overview();
  });
  app.put(
    "/api/cloud/billing",
    { schema: { body: CloudBilling, response: { 200: CloudOverview } } },
    async (req) => {
      enabled();
      const actor = requireAdmin(req);
      if (actor.viaApiKey) throw forbidden("Change the billing preference from the web app");
      await withTx(db, async (tx) => {
        const state = await loadCloudState(tx, "UPDATE");
        if (state.billing_interval === req.body.billingInterval) return;
        if (orderOpen(state))
          throw conflict("billing_in_progress", "An order already uses this billing period");
        await tx.query(
          "UPDATE cloud_settings SET billing_interval = $1, revision = revision + 1 WHERE id = true",
          [req.body.billingInterval],
        );
        await audit(
          tx,
          req,
          "cloud.billing.update",
          { type: "cloud", id: "instance" },
          { billingInterval: req.body.billingInterval },
        );
      });
      return overview();
    },
  );
}
