import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

export async function until(read) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const result = await read();
    if (result) return result;
    await sleep(500);
  }
  throw new Error("Timed out waiting for a local service");
}

// Only contact the local application and its disposable Mailpit inbox.
export function probe(port, mailPort) {
  async function request(path, body, cookie, status = 200) {
    const headers = {};
    if (body) headers["Content-Type"] = "application/json";
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: body ? "POST" : "GET",
      headers,
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, status);
    return response;
  }

  async function messages() {
    const response = await fetch(`http://127.0.0.1:${mailPort}/api/v1/messages`, {
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
    assert.equal(response.status, 200);
    return (await response.json()).messages;
  }

  async function mailTo(address, previous = []) {
    const ids = new Set(previous.map((m) => m.ID));
    return until(async () =>
      (await messages()).find((m) => !ids.has(m.ID) && m.To.some((to) => to.Address === address)),
    );
  }

  async function login(email) {
    assert.ok((await (await request("/healthz")).json()).ok);
    assert.ok((await (await request("/login")).text()).includes("<html"));
    const config = await (await request("/api/auth/config")).json();
    assert.equal(config.deployment, "self_hosted");
    assert.equal(config.emailLogin, true);
    const previous = await messages();
    await request("/api/auth/email/start", { email });
    const code = (await mailTo(email, previous)).Subject.match(/\b\d{6}\b/)?.[0];
    assert.ok(code);
    const response = await request("/api/auth/email/verify", { email, code });
    assert.equal((await response.json()).status, "signed_in");
    const cookie = response.headers
      .getSetCookie()
      .find((value) => value.startsWith("marscal_session="))
      ?.split(";")[0];
    assert.ok(cookie);
    const me = await (await request("/api/me", undefined, cookie)).json();
    assert.ok(me.isAdmin && me.email === email);
    return cookie;
  }

  return { request, messages, mailTo, login };
}
