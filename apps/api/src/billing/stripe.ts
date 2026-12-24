import type { BillingInterval, PaymentStatus } from "@marscal/contracts";
import Stripe from "stripe";
import { type CloudState, cloudPrice } from "../cloud.js";
import type { StripeSettings } from "../config.js";
import { badRequest, conflict, HttpError } from "../lib/errors.js";
import { checkPrice, prices, productId } from "./stripe-catalog.js";

export interface Order {
  id: string;
  price: string;
  quantity: number;
  customer: string | null;
  expires: Date;
}

export type Snapshot = {
  status: PaymentStatus;
  customer?: string;
  subscription?: string;
  until?: Date;
  cancelAtEnd?: boolean;
};

function unavailable() {
  return new HttpError(503, "billing_unavailable", "Stripe is unavailable. Please try again.");
}

// Stripe errors can contain customer details, request parameters or hosted links.
async function request<T>(operation: Promise<T>) {
  try {
    return await operation;
  } catch {
    throw unavailable();
  }
}

function hosted(url: string | null, host: string) {
  if (!url || new URL(url).origin !== `https://${host}`) throw unavailable();
  return { url };
}

const objectId = (v: string | { id: string } | null | undefined) =>
  typeof v === "string" ? v : v?.id;

// Map the random first eight UUID digits to letters for the Dashboard label.
// Retrying a checkout must reproduce the same request, including this label.
function integrationLabel(orderId: string) {
  const suffix = orderId
    .slice(0, 8)
    .replace(/[0-9]/g, (digit) => String.fromCharCode(103 + Number(digit)));
  return `marscal_team_${suffix}`;
}

export class StripeBilling {
  private constructor(
    private readonly client: Stripe,
    private readonly settings: StripeSettings,
    private readonly returnUrl: string,
    readonly price: Record<BillingInterval, string>,
  ) {}

  static async connect(settings: StripeSettings, origin: string, injected?: Stripe) {
    const { live } = settings;
    if (!settings.key.includes(live ? "_live_" : "_test_"))
      throw new Error("The Stripe key does not match the configured mode");
    const client = injected ?? new Stripe(settings.key, { timeout: 6500, maxNetworkRetries: 0 });
    const account = await request(client.accounts.retrieveCurrent());
    if (
      account.id !== settings.account ||
      !/\bmarscal\b/i.test(account.settings?.dashboard?.display_name ?? "")
    )
      throw new Error("Select the Marscal Stripe account");
    const [product, catalog, portal, tax, registrations] = await Promise.all([
      request(client.products.retrieve(productId)),
      request(client.prices.list({ lookup_keys: prices.map((p) => p.key), active: true })),
      request(client.billingPortal.configurations.retrieve(settings.portal)),
      request(client.tax.settings.retrieve()),
      request(client.tax.registrations.list({ status: "active", limit: 100 })),
    ]);
    if (
      product.livemode !== live ||
      !product.active ||
      product.metadata.service !== "marscal" ||
      objectId(product.tax_code) !== "txcd_10103001" ||
      catalog.has_more ||
      catalog.data.length !== prices.length
    )
      throw new Error("Review the Marscal Team product and prices");
    const ids = { month: "", year: "" };
    for (const plan of prices) {
      const row = catalog.data.find((p) => p.lookup_key === plan.key);
      if (!row) throw new Error("Missing Marscal price");
      checkPrice(row, plan, live);
      ids[plan.interval] = row.id;
    }
    const features = portal.features;
    if (
      portal.livemode !== live ||
      !portal.active ||
      portal.metadata?.service !== "marscal" ||
      !features.payment_method_update.enabled ||
      !features.invoice_history.enabled ||
      !features.subscription_cancel.enabled ||
      features.subscription_cancel.mode !== "at_period_end" ||
      features.subscription_update.enabled
    )
      throw new Error("Review the Marscal portal configuration");
    if (
      tax.livemode !== live ||
      tax.status !== "active" ||
      tax.head_office?.address.country !== "IT" ||
      !registrations.data.some(
        (r) => r.livemode === live && r.country === "IT" && r.status === "active",
      )
    )
      throw new Error("An active Italian Stripe Tax registration is required");
    return new StripeBilling(client, settings, `${origin}/app/billing`, ids);
  }

  async checkout(order: Order, existing: string | null) {
    // All inputs to create are stable across retries, including a lost HTTP response.
    const session = existing
      ? await request(this.client.checkout.sessions.retrieve(existing))
      : await request(
          this.client.checkout.sessions.create(
            {
              mode: "subscription",
              integration_identifier: integrationLabel(order.id),
              client_reference_id: order.id,
              ...(order.customer
                ? { customer: order.customer, customer_update: { address: "auto", name: "auto" } }
                : {}),
              line_items: [{ price: order.price, quantity: order.quantity }],
              subscription_data: { metadata: { marscal_order: order.id } },
              automatic_tax: { enabled: true },
              tax_id_collection: { enabled: true },
              billing_address_collection: "required",
              expires_at: Math.floor(order.expires.getTime() / 1000),
              success_url: `${this.returnUrl}?checkout=return`,
              cancel_url: `${this.returnUrl}?checkout=cancel`,
            },
            { idempotencyKey: `marscal-order-${order.id}` },
          ),
        );
    if (
      session.livemode !== this.settings.live ||
      session.mode !== "subscription" ||
      session.client_reference_id !== order.id ||
      (order.customer && objectId(session.customer) !== order.customer)
    )
      throw unavailable();
    if (session.status !== "open")
      throw conflict("checkout_closed", "Refresh Billing to see the latest payment status");
    return { id: session.id, ...hosted(session.url, "checkout.stripe.com") };
  }

  async portal(customer: string) {
    const session = await request(
      this.client.billingPortal.sessions.create({
        configuration: this.settings.portal,
        customer,
        return_url: this.returnUrl,
      }),
    );
    if (session.livemode !== this.settings.live || session.customer !== customer)
      throw unavailable();
    return hosted(session.url, "billing.stripe.com");
  }

  verify(raw: Buffer, signature: string | undefined) {
    try {
      if (!signature || !Buffer.isBuffer(raw)) throw new Error();
      const event = this.client.webhooks.constructEvent(
        raw,
        signature,
        this.settings.webhookSecret,
      );
      if (
        event.livemode !== this.settings.live ||
        event.account ||
        event.context ||
        !event.id ||
        !event.data?.object
      )
        throw new Error();
      return event;
    } catch {
      throw badRequest("invalid_webhook", "Invalid Stripe event");
    }
  }

  // Events are notifications, not a ledger. Always read the current Stripe objects
  // so a delayed success cannot re-enable a canceled subscription.
  async snapshot(state: CloudState): Promise<Snapshot> {
    if (!state.stripe_checkout || !state.stripe_order || !state.stripe_quantity)
      throw unavailable();
    let customer = state.stripe_customer;
    let subscription = state.stripe_subscription;
    if (!subscription) {
      // Only a completed Checkout Session can establish the first binding.
      const checkout = await request(this.client.checkout.sessions.retrieve(state.stripe_checkout));
      if (
        checkout.id !== state.stripe_checkout ||
        checkout.livemode !== this.settings.live ||
        checkout.mode !== "subscription" ||
        checkout.client_reference_id !== state.stripe_order
      )
        throw unavailable();
      if (checkout.status === "expired") return { status: "expired" };
      if (checkout.status !== "complete") return { status: "checkout" };
      if (customer && customer !== objectId(checkout.customer)) throw unavailable();
      customer = objectId(checkout.customer) ?? null;
      subscription = objectId(checkout.subscription) ?? null;
    }
    if (!customer || !subscription) throw unavailable();
    const sub = await request(
      this.client.subscriptions.retrieve(subscription, { expand: ["latest_invoice"] }),
    );
    if (
      sub.livemode !== this.settings.live ||
      objectId(sub.customer) !== customer ||
      subscription !== sub.id ||
      sub.metadata.marscal_order !== state.stripe_order
    )
      throw unavailable();
    const binding = { customer, subscription: sub.id };
    const expectedAmount = cloudPrice(state.stripe_quantity, state.billing_interval);
    if (sub.status === "canceled" || sub.status === "incomplete_expired")
      return { ...binding, status: "canceled" };
    const item = sub.items.data[0];
    const invoice = sub.latest_invoice;
    if (
      !item ||
      sub.items.has_more ||
      sub.items.data.length !== 1 ||
      item.price.id !== state.stripe_price ||
      item.price.id !== this.price[state.billing_interval] ||
      item.quantity !== state.stripe_quantity ||
      item.price.livemode !== this.settings.live ||
      objectId(item.price.product) !== productId ||
      !sub.automatic_tax.enabled
    )
      return { ...binding, status: "pending" };
    if (["past_due", "unpaid", "paused"].includes(sub.status))
      return { ...binding, status: "past_due" };
    if (
      sub.status !== "active" ||
      !invoice ||
      typeof invoice === "string" ||
      invoice.livemode !== this.settings.live ||
      invoice.status !== "paid" ||
      invoice.amount_paid < expectedAmount ||
      invoice.amount_paid_off_stripe ||
      invoice.amount_remaining !== 0 ||
      invoice.currency !== "eur" ||
      objectId(invoice.customer) !== customer ||
      objectId(invoice.parent?.subscription_details?.subscription) !== sub.id ||
      invoice.automatic_tax.status !== "complete"
    )
      return { ...binding, status: "pending" };
    const line = invoice.lines.data.find(
      (l) =>
        objectId(l.pricing?.price_details?.price) === item.price.id &&
        l.quantity === item.quantity &&
        l.amount === expectedAmount &&
        l.period.end === item.current_period_end &&
        l.period.start === item.current_period_start,
    );
    if (!line) return { ...binding, status: "pending" };
    const until = new Date(Math.min(line.period.end, sub.cancel_at ?? line.period.end) * 1000);
    return {
      ...binding,
      status: "active",
      until,
      cancelAtEnd: sub.cancel_at_period_end || !!sub.cancel_at,
    };
  }

  async discard(order: string, sessionId: string) {
    const current = await request(this.client.checkout.sessions.retrieve(sessionId));
    if (current.client_reference_id !== order || current.livemode !== this.settings.live)
      throw unavailable();
    if (current.status === "expired") return;
    if (current.status !== "open")
      throw conflict("checkout_closed", "Payment processing has started");
    const closed = await request(this.client.checkout.sessions.expire(sessionId));
    if (closed.status !== "expired") throw unavailable();
  }
}

/** The stored identifier that ties a verified event to one organisation. */
export function eventBinding(event: Stripe.Event) {
  const obj = event.data.object as { id?: string; customer?: string };
  if (event.type.startsWith("checkout.session."))
    return obj.id ? ({ kind: "stripe_checkout", id: obj.id } as const) : null;
  if (event.type.startsWith("customer.subscription."))
    return obj.id ? ({ kind: "stripe_subscription", id: obj.id } as const) : null;
  if (event.type.startsWith("invoice.") && typeof obj.customer === "string")
    return { kind: "stripe_customer", id: obj.customer } as const;
  return null;
}

export function concernsOrder(event: Stripe.Event, state: CloudState) {
  if (!state.stripe_checkout) return false;
  const obj = event.data.object as {
    id?: string;
    customer?: string;
    metadata?: Record<string, string>;
  };
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_failed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.expired":
      return obj.id === state.stripe_checkout;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return (
        obj.id === state.stripe_subscription || obj.metadata?.marscal_order === state.stripe_order
      );
    case "invoice.paid":
    case "invoice.payment_failed":
    case "invoice.payment_action_required":
    case "invoice.finalization_failed":
      return !!state.stripe_customer && obj.customer === state.stripe_customer;
    default:
      return false;
  }
}
