import { ANNUAL_CENTS, MONTHLY_CENTS } from "../cloud.js";

export const productId = "prod_marscal_team";
const productName = "Marscal Team";
export const prices = [
  { interval: "month", amount: MONTHLY_CENTS, key: "marscal_team_eur_month_v1" },
  { interval: "year", amount: ANNUAL_CENTS, key: "marscal_team_eur_year_v1" },
] as const;

interface Account {
  id: string;
  settings?: { dashboard?: { display_name?: string } };
}
interface Product {
  id: string;
  name: string;
  active: boolean;
  livemode: boolean;
}
interface Price {
  id: string;
  product: string | object;
  lookup_key: string | null;
  currency: string;
  unit_amount: number | null;
  recurring?: { interval: string; interval_count: number; usage_type: string } | null;
  transform_quantity?: object | null;
  tax_behavior: string | null;
  billing_scheme: string;
  active: boolean;
  livemode: boolean;
}
interface Page<T> {
  data: T[];
  has_more: boolean;
}

export function checkPrice(p: Price, plan: (typeof prices)[number], live = false) {
  if (
    p.product !== productId ||
    !p.active ||
    p.livemode !== live ||
    p.currency !== "eur" ||
    p.lookup_key !== plan.key ||
    p.unit_amount !== plan.amount ||
    p.billing_scheme !== "per_unit" ||
    p.transform_quantity ||
    p.tax_behavior !== "exclusive" ||
    p.recurring?.interval !== plan.interval ||
    p.recurring.interval_count !== 1 ||
    p.recurring.usage_type !== "licensed"
  )
    throw new Error(`Conflicting price ${plan.key}. Review the catalogue.`);
}

function checkProduct(p: Product, live: boolean) {
  if (p.id !== productId || p.name !== productName || p.livemode !== live || !p.active)
    throw new Error("Conflicting Marscal Team product. Review the catalogue.");
}

/** Offline provisioning only. No customer operations and no key in command arguments. */
export async function stripeCatalog(
  env: NodeJS.ProcessEnv,
  apply = false,
  send: typeof fetch = fetch,
) {
  const live = env.MARSCAL_STRIPE_MODE === "live";
  const key = (live ? env.MARSCAL_STRIPE_LIVE_KEY : env.MARSCAL_STRIPE_TEST_KEY)?.trim() ?? "";
  const expected =
    (live ? env.MARSCAL_STRIPE_ACCOUNT_ID : env.MARSCAL_STRIPE_SANDBOX_ID)?.trim() ?? "";
  if (
    !(live ? /^(sk|rk)_live_[a-zA-Z0-9]+$/ : /^(sk|rk)_test_[a-zA-Z0-9]+$/).test(key) ||
    !/^acct_[a-zA-Z0-9]+$/.test(expected)
  )
    throw new Error("Supply a Marscal key and account ID for the selected mode.");
  async function stripe<T>(
    path: string,
    create?: { id: string; fields: Record<string, string> },
  ): Promise<T> {
    const response = await send(`https://api.stripe.com/v1/${path}`, {
      method: create ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${key}`,
        ...(create ? { "Idempotency-Key": `${expected}-${create.id}` } : {}),
      },
      ...(create ? { body: new URLSearchParams(create.fields) } : {}),
    });
    if (!response.ok)
      throw new Error(`Stripe returned HTTP ${response.status} for ${path.split("?")[0]}`);
    return (await response.json()) as T;
  }
  const account = await stripe<Account>("account");
  if (
    account.id !== expected ||
    !/\bmarscal\b/i.test(account.settings?.dashboard?.display_name ?? "")
  )
    throw new Error("Select the dedicated Marscal account before modifying the catalogue.");

  const products = await stripe<Page<Product>>("products?limit=100");
  const matches = products.data.filter(
    (p) => p.id === productId || p.name.toLowerCase() === productName.toLowerCase(),
  );
  if (products.has_more || matches.length > 1)
    throw new Error("Review all existing products in this account.");
  const product = matches[0];
  if (product) checkProduct(product, live);
  const query = new URLSearchParams({ limit: "100" });
  for (const plan of prices) query.append("lookup_keys[]", plan.key);
  const found = await stripe<Page<Price>>(`prices?${query}`);
  if (found.has_more) throw new Error("Review all existing prices in this account.");
  for (const p of found.data) {
    const plan = prices.find((x) => x.key === p.lookup_key);
    if (!product || !plan) throw new Error("Unexpected price in this account.");
    checkPrice(p, plan, live);
  }

  if (!product && apply)
    checkProduct(
      await stripe<Product>("products", {
        id: productId,
        fields: {
          id: productId,
          name: productName,
          unit_label: "member",
          tax_code: "txcd_10103001",
          "metadata[service]": "marscal",
        },
      }),
      live,
    );
  const result = [];
  for (const plan of prices) {
    let price = found.data.find((p) => p.lookup_key === plan.key);
    if (!price && apply) {
      price = await stripe<Price>("prices", {
        id: plan.key,
        fields: {
          product: productId,
          currency: "eur",
          lookup_key: plan.key,
          unit_amount: String(plan.amount),
          tax_behavior: "exclusive",
          "recurring[interval]": plan.interval,
          "recurring[usage_type]": "licensed",
        },
      });
      checkPrice(price, plan, live);
    }
    result.push({ ...plan, id: price?.id ?? null });
  }
  return { live, account: expected, product: productId, prices: result };
}
