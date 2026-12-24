import { randomUUID } from "node:crypto";
import { BillingAction, BillingLink, CheckoutRequest } from "@marscal/contracts";
import type { FastifyRequest } from "fastify";
import type Stripe from "stripe";
import type { AppDeps, TypedApp } from "../app.js";
import { requireAdmin } from "../auth/guard.js";
import { type CloudState, loadCloudState, orderOpen, seatsInUse } from "../cloud.js";
import { type Tx, withTx } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { conflict, forbidden, HttpError } from "../lib/errors.js";
import { concernsOrder, eventBinding, StripeBilling } from "./stripe.js";

function admin(req: FastifyRequest) {
  const user = requireAdmin(req);
  if (user.viaApiKey) throw forbidden("Use the web app to manage billing");
}

// Only the Stripe handlers need to serialize remote lookups. Keep the settings
// row available to the booking transaction's FOR SHARE until the final update.
// The lock is per organisation: one slow Stripe reply never holds up the others.
async function billingState(tx: Tx, workspace = "") {
  await tx.query("SELECT pg_advisory_xact_lock(hashtext('marscal_stripe_sync'), hashtext($1))", [
    workspace,
  ]);
  return loadCloudState(tx);
}

const limits = { rateLimit: { max: 20, timeWindow: "1 minute" } };
const target = { type: "cloud", id: "instance" };

export async function stripeRoutes(app: TypedApp, { config, db }: AppDeps, injected?: Stripe) {
  const settings = config.cloud?.stripe;
  if (!settings) return;
  if (!config.cloud || config.cloud.teamAccessUntil)
    throw new Error("Stripe needs a cloud deployment without operator grants");
  const shared = "workspace" in db ? db : undefined;
  const limit = config.cloud.hostLimit;
  const sameAccount = (state: CloudState) =>
    !state.stripe_account || state.stripe_account === settings.account;
  // A dedicated instance has one organisation, so a mismatch stops it at startup.
  if (!shared && !sameAccount(await loadCloudState(db)))
    throw new Error("Use the original Stripe account for this organisation");
  const billing = await StripeBilling.connect(settings, config.publicUrl, injected);

  app.post(
    "/api/cloud/checkout",
    { schema: { body: CheckoutRequest, response: { 200: BillingLink } }, config: limits },
    async (req, reply) => {
      admin(req);
      const { quantity, billingInterval, revision } = req.body;
      // Commit the attempt first. After a network failure another admin can safely
      // resume this same order. No hosted URL is returned before the binding commits.
      const order = await withTx(db, async (tx) => {
        const state = await loadCloudState(tx, "UPDATE");
        if (!sameAccount(state))
          throw conflict("billing_account_changed", "Billing for this organisation has moved");
        if (orderOpen(state)) {
          if (
            state.stripe_status !== "checkout" ||
            state.billing_interval !== billingInterval ||
            state.stripe_quantity !== quantity ||
            state.stripe_price !== billing.price[billingInterval] ||
            !state.stripe_order ||
            !state.stripe_checkout_expires
          )
            throw conflict("billing_in_progress", "Refresh Billing and review the existing order");
          return {
            id: state.stripe_order,
            price: state.stripe_price,
            quantity,
            expires: state.stripe_checkout_expires,
            customer: state.stripe_customer,
            session: state.stripe_checkout,
          };
        }
        if (state.revision !== revision || billingInterval !== state.billing_interval)
          throw conflict("billing_changed", "Review the updated billing preference");
        const seats = await seatsInUse(tx, config);
        if (quantity < seats || quantity > limit)
          throw conflict(
            "billing_seats",
            "Check active members, pending invitations and the seat limit",
          );
        const id = randomUUID();
        const expires = new Date(Date.now() + 60 * 60 * 1000);
        const price = billing.price[billingInterval];
        await tx.query(
          `UPDATE cloud_settings SET stripe_account=$1, stripe_order=$2, stripe_price=$3,
        stripe_quantity=$4, stripe_checkout_expires=$5, stripe_status='checkout',stripe_checkout=NULL,
        stripe_paid_until=NULL,stripe_subscription=NULL,stripe_cancel_at_end=false,revision=revision+1 WHERE id`,
          [settings.account, id, price, quantity, expires],
        );
        await audit(tx, req, "cloud.checkout.start", target, { quantity, billingInterval });
        return { id, price, quantity, expires, customer: state.stripe_customer, session: null };
      });
      const checkout = await billing.checkout(order, order.session);
      const result = await db.query(
        `UPDATE cloud_settings SET stripe_checkout=$1 WHERE id
        AND stripe_order=$2 AND stripe_status='checkout' AND (stripe_checkout IS NULL OR stripe_checkout=$1)`,
        [checkout.id, order.id],
      );
      if (!result.rowCount) throw conflict("checkout_closed", "This order has closed");
      reply.header("Cache-Control", "no-store");
      return { url: checkout.url };
    },
  );

  app.post(
    "/api/cloud/checkout/discard",
    { schema: { body: CheckoutRequest }, config: limits },
    async (req, reply) => {
      admin(req);
      await withTx(db, async (tx) => {
        const state = await billingState(tx, shared?.workspace);
        if (
          !sameAccount(state) ||
          state.stripe_status !== "checkout" ||
          !state.stripe_order ||
          state.revision !== req.body.revision ||
          state.stripe_quantity !== req.body.quantity ||
          state.billing_interval !== req.body.billingInterval
        )
          throw conflict("checkout_changed", "Refresh Billing to review the current order");
        // A session that never committed its ID was never given to any browser.
        if (state.stripe_checkout) await billing.discard(state.stripe_order, state.stripe_checkout);
        const closed = await tx.query(
          `UPDATE cloud_settings SET stripe_status='expired', revision=revision+1
             WHERE id AND stripe_order=$1 AND stripe_status='checkout'
             AND stripe_checkout IS NOT DISTINCT FROM $2`,
          [state.stripe_order, state.stripe_checkout],
        );
        if (!closed.rowCount)
          throw conflict("checkout_changed", "Refresh Billing to review the current order");
        await audit(tx, req, "cloud.checkout.discard", target);
      });
      return reply.code(204).send();
    },
  );

  app.post(
    "/api/cloud/portal",
    { schema: { body: BillingAction, response: { 200: BillingLink } }, config: limits },
    async (req, reply) => {
      admin(req);
      const state = await loadCloudState(db);
      if (!state.stripe_customer || state.stripe_account !== settings.account)
        throw conflict("no_customer", "No Stripe customer is connected");
      const link = await billing.portal(state.stripe_customer);
      await audit(db, req, "cloud.portal.open", target);
      reply.header("Cache-Control", "no-store");
      return link;
    },
  );

  // Encapsulate the binary parser so every other endpoint keeps Fastify's
  // strict JSON parsing. The signature covers the exact bytes Stripe sent.
  await app.register(async (scope) => {
    scope.removeContentTypeParser("application/json");
    scope.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, buffer, done) =>
      done(null, buffer),
    );
    scope.post("/api/cloud/stripe/webhook", { schema: { hide: true } }, async (req, reply) => {
      const signature = req.headers["stripe-signature"];
      const event = billing.verify(
        req.body as Buffer,
        typeof signature === "string" ? signature : undefined,
      );
      const sync = async (tx: Tx) => {
        const state = await billingState(tx, shared?.workspace);
        if (
          state.stripe_account !== settings.account ||
          !orderOpen(state) ||
          !concernsOrder(event, state)
        )
          return;
        const inserted = await tx.query(
          "INSERT INTO stripe_events(id) VALUES ($1) ON CONFLICT DO NOTHING",
          [event.id],
        );
        if (!inserted.rowCount) return;
        // The invoice, subscription and checkout must describe the same order.
        // Verification failures roll back the receipt so Stripe can retry.
        const current = await billing.snapshot(state);
        if (current.status === "checkout") {
          // A subscription event can precede checkout completion. For a terminal
          // session event, ask Stripe to retry if the read is still stale.
          if (event.type.startsWith("checkout.session."))
            throw new HttpError(503, "checkout_pending", "Checkout is still open");
          return;
        }
        await tx.query(
          `UPDATE cloud_settings SET stripe_status=$1,stripe_paid_until=$2,
          stripe_cancel_at_end=$3,stripe_customer=COALESCE(stripe_customer,$4),
          stripe_subscription=COALESCE(stripe_subscription,$5),revision=revision+1
          WHERE id`,
          [
            current.status,
            current.until ?? null,
            current.cancelAtEnd ?? false,
            current.customer ?? null,
            current.subscription ?? null,
          ],
        );
        await audit(tx, { ip: req.ip }, "cloud.subscription.sync", target, {
          status: current.status,
          event: event.type,
        });
      };
      if (!shared) await withTx(db, sync);
      else {
        // Only identifiers this service stored select an organisation. Metadata, which
        // anyone with access to the Stripe account can edit, never does.
        const binding = eventBinding(event);
        const id = binding && (await shared.resolve(binding.kind, binding.id));
        if (id) await shared.run(id, () => withTx(shared, sync));
      }
      return reply.code(204).send();
    });
  });
}
