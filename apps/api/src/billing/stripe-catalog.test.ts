import { expect, it } from "vitest";
import { stripeCatalog } from "./stripe-catalog.js";

const env = {
  MARSCAL_STRIPE_TEST_KEY: "rk_test_example",
  MARSCAL_STRIPE_SANDBOX_ID: "acct_example",
};
function sandbox(display = "Sandbox di Marscal") {
  const products: unknown[] = [];
  const prices: Record<string, unknown>[] = [];
  const changes: string[] = [];
  const send: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    expect(init?.redirect).toBe("error");
    if (path === "/v1/account")
      return Response.json({
        id: "acct_example",
        settings: { dashboard: { display_name: display } },
      });
    if (init?.method === "GET")
      return Response.json({ data: path === "/v1/products" ? products : prices, has_more: false });
    expect(init?.body).toBeInstanceOf(URLSearchParams);
    expect(new Headers(init?.headers).get("Idempotency-Key")).toMatch(/^acct_example-/);
    const data = Object.fromEntries(init?.body as URLSearchParams);
    changes.push(path);
    const base = { ...data, active: true, livemode: false };
    if (path === "/v1/products") {
      products.push(base);
      return Response.json(base);
    }
    expect(path).toBe("/v1/prices");
    const result = {
      ...base,
      id: `price_${prices.length}`,
      unit_amount: Number(data.unit_amount),
      billing_scheme: "per_unit",
      recurring: {
        interval: data["recurring[interval]"],
        interval_count: 1,
        usage_type: data["recurring[usage_type]"],
      },
    };
    prices.push(result);
    return Response.json(result);
  };
  return { send, changes, prices };
}

it("rejects live credentials, another account and the Infrar catalogue before any write", async () => {
  const mock = sandbox();
  await expect(
    stripeCatalog({ ...env, MARSCAL_STRIPE_TEST_KEY: "sk_live_example" }, true, mock.send),
  ).rejects.toThrow("selected mode");
  await expect(
    stripeCatalog({ ...env, MARSCAL_STRIPE_SANDBOX_ID: "acct_elsewhere" }, true, mock.send),
  ).rejects.toThrow("dedicated");
  const other = sandbox("Infrar");
  await expect(stripeCatalog(env, true, other.send)).rejects.toThrow("dedicated");
  expect([...mock.changes, ...other.changes]).toHaveLength(0);
});

it("previews, creates and reuses Team monthly and annual prices without a free subscription", async () => {
  const { send, changes, prices } = sandbox();
  const preview = await stripeCatalog(env, false, send);
  expect(preview.prices.map((p) => [p.amount, p.interval, p.id])).toEqual([
    [1200, "month", null],
    [12000, "year", null],
  ]);
  expect(changes).toHaveLength(0);
  const created = await stripeCatalog(env, true, send);
  expect(await stripeCatalog(env, true, send)).toEqual(created);
  expect(changes).toEqual(["/v1/products", "/v1/prices", "/v1/prices"]);
  expect(prices[0]).toBeDefined();
  Object.assign(prices[0] ?? {}, { unit_amount: 900 });
  await expect(stripeCatalog(env, true, send)).rejects.toThrow("Conflicting price");
  expect(changes).toHaveLength(3);
});
