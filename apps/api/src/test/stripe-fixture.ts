import Stripe from "stripe";
import { prices, productId } from "../billing/stripe-catalog.js";

export const settings = {
  live: false,
  key: "rk_test_example",
  account: "acct_test",
  portal: "bpc_example",
  webhookSecret: "whsec_example",
};

const priceData = prices.map((p) => ({
  id: `price_${p.interval}`,
  product: productId,
  lookup_key: p.key,
  unit_amount: p.amount,
  currency: "eur",
  tax_behavior: "exclusive",
  billing_scheme: "per_unit",
  active: true,
  livemode: false,
  recurring: { interval: p.interval, interval_count: 1, usage_type: "licensed" },
}));

// Exercise the real SDK, including request encoding and webhook signature checks.
// Only the transport is replaced, and no credentials leave the test process.
export function fixture() {
  const start = Math.floor(Date.now() / 1000);
  const end = start + 30 * 86400;
  const line = {
    amount: 2400,
    quantity: 2,
    pricing: { price_details: { price: "price_month" } },
    period: { start, end },
  };
  const invoice = {
    id: "in_paid",
    customer: "cus_team",
    parent: { subscription_details: { subscription: "sub_team" } },
    currency: "eur",
    status: "paid",
    automatic_tax: { status: "complete" },
    amount_paid: 2928,
    amount_remaining: 0,
    livemode: false,
    lines: { data: [line] },
  };
  const sub = {
    id: "sub_team",
    livemode: false,
    customer: "cus_team",
    status: "active",
    automatic_tax: { enabled: true },
    items: {
      has_more: false,
      data: [
        { quantity: 2, price: priceData[0], current_period_start: start, current_period_end: end },
      ],
    },
    latest_invoice: invoice,
    metadata: { marscal_order: "" },
    cancel_at_period_end: false,
  };
  const open = {
    id: "cs_test_session",
    mode: "subscription",
    livemode: false,
    status: "open",
    client_reference_id: "",
    url: "https://checkout.stripe.com/c/pay/cs_test_session",
  };
  const fake = {
    requests: [] as URLSearchParams[],
    keys: new Set<string>(),
    portals: [] as URLSearchParams[],
    paid: false,
    registered: true,
    failRead: false,
    failCreate: false,
    sub,
    invoice,
    line,
    open,
    reads: 0,
    onRead: async () => {},
  };
  const send: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    const body = new URLSearchParams(String(init?.body ?? ""));
    switch (path) {
      case "/v1/account":
        return Response.json({
          id: settings.account,
          settings: { dashboard: { display_name: "Sandbox di Marscal" } },
        });
      case `/v1/products/${productId}`:
        return Response.json({
          id: productId,
          livemode: false,
          active: true,
          metadata: { service: "marscal" },
          tax_code: "txcd_10103001",
        });
      case "/v1/prices":
        return Response.json({ data: priceData, has_more: false });
      case "/v1/tax/settings":
        return Response.json({
          livemode: false,
          status: "active",
          head_office: { address: { country: "IT" } },
        });
      case "/v1/tax/registrations":
        return Response.json({
          data: fake.registered ? [{ status: "active", livemode: false, country: "IT" }] : [],
        });
      case "/v1/billing_portal/configurations/bpc_example":
        return Response.json({
          active: true,
          livemode: false,
          metadata: { service: "marscal" },
          features: {
            invoice_history: { enabled: true },
            payment_method_update: { enabled: true },
            subscription_cancel: { enabled: true, mode: "at_period_end" },
            subscription_update: { enabled: false },
          },
        });
      case "/v1/billing_portal/sessions":
        fake.portals.push(body);
        return Response.json({
          livemode: false,
          customer: "cus_team",
          url: "https://billing.stripe.com/p/session/test",
        });
      case "/v1/checkout/sessions":
        fake.keys.add(new Headers(init?.headers).get("idempotency-key") ?? "");
        fake.requests.push(body);
        open.client_reference_id = body.get("client_reference_id") ?? "";
        sub.metadata.marscal_order = body.get("subscription_data[metadata][marscal_order]") ?? "";
        if (fake.failCreate) throw new Error("lost response");
        return Response.json(open);
      case "/v1/checkout/sessions/cs_test_session":
        fake.reads++;
        if (fake.failRead) throw new Error("unavailable");
        if (fake.paid)
          return Response.json({
            ...open,
            status: "complete",
            customer: sub.customer,
            subscription: sub.id,
          });
        return Response.json(open);
      case "/v1/subscriptions/sub_team":
        await fake.onRead();
        fake.reads++;
        return Response.json(fake.sub);
      case "/v1/checkout/sessions/cs_test_session/expire":
        open.status = "expired";
        return Response.json(open);
      default:
        throw new Error("Unexpected request");
    }
  };
  const sdk = new Stripe(settings.key, {
    httpClient: Stripe.createFetchHttpClient(send),
    maxNetworkRetries: 0,
  });
  return { fake, sdk };
}
