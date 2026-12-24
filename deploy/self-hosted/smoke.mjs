// node deploy/self-hosted/smoke.mjs <local-image> [previous-local-image]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probe, until } from "./probe.mjs";

const [, , candidate, previous] = process.argv;
assert.ok(candidate, "Supply the local image to test");
const cwd = mkdtempSync(join(tmpdir(), "marscal-"));
const project = `smoke-${randomUUID()}`;
const env = {
  COMPOSE_PROJECT_NAME: project,
  COMPOSE_FILE: "compose.yaml:compose.override.yaml",
  MARSCAL_IMAGE: previous || candidate,
};
for (const name of ["PATH", "HOME", "DOCKER_HOST", "DOCKER_CONTEXT", "XDG_RUNTIME_DIR"]) {
  if (process.env[name]) env[name] = process.env[name];
}
const admin = "owner@example.test";
const guest = "guest@outside.test";
let stage = "setup";

function run(command, args, input) {
  const result = spawnSync(command, args, { cwd, env, input, maxBuffer: 16 * 1024 * 1024 });
  // Do not echo environment, database contents, cookies or message bodies.
  if (result.status !== 0) throw new Error(`${command} failed at ${stage}`);
  return result.stdout;
}

const compose = (...args) => run("docker", ["compose", ...args]);
const port = (service, internal) =>
  compose("port", service, internal).toString().trim().split(":").at(-1);

async function start() {
  compose("up", "-d", "--wait", "postgres", "mailpit");
  const inbox = port("mailpit", "8025");
  await until(() =>
    probe(0, inbox)
      .messages()
      .catch(() => null),
  );
  compose("up", "-d", "--wait", "--force-recreate", "--no-deps", "marscal");
  return probe(port("marscal", "3000"), inbox);
}

async function book(app) {
  await app.request("/metrics", undefined, undefined, 401);
  await app.request("/api/auth/email/start", { email: guest }, undefined, 400);
  const cookie = await app.login(admin);
  stage = "event creation";
  const event = { slug: "intro", title: "Intro", durationMinutes: 30 };
  const created = await (await app.request("/api/event-types", event, cookie, 201)).json();
  const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString();
  const query = new URLSearchParams({ eventTypeId: created.id, start: day(2), end: day(10) });
  const { slots } = await (await app.request(`/api/public/slots?${query}`)).json();
  stage = "guest booking";
  const booking = {
    eventTypeId: created.id,
    start: slots[0].start,
    attendee: { name: "Guest", email: guest, timezone: "UTC" },
  };
  const result = await app.request("/api/public/bookings", booking, undefined, 201);
  const { uid, status } = await result.json();
  assert.ok(uid && status === "accepted");
  await app.request("/api/public/bookings", booking, undefined, 409);
  stage = "booking notification";
  const message = await app.mailTo(guest);
  const inbox = `http://127.0.0.1:${port("mailpit", "8025")}`;
  const response = await fetch(`${inbox}/api/v1/message/${message.ID}`, {
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  const link = `https://cal.example.test/booking/${uid}?token=`;
  assert.ok((await response.json()).Text.includes(link));
  return uid;
}

async function verify(app, uid) {
  const cookie = await app.login(admin);
  const bookings = await (await app.request("/api/bookings", undefined, cookie)).json();
  assert.ok(bookings.some((b) => b.uid === uid && b.status === "accepted"));
}

try {
  for (const file of ["compose.yaml", "init.sql", "check.mjs", "setup.sh"]) {
    copyFileSync(join(import.meta.dirname, file), join(cwd, file));
  }
  writeFileSync(
    join(cwd, "compose.override.yaml"),
    `services:
  mailpit:
    image: axllent/mailpit:v1.31.6
    ports: ["127.0.0.1::8025"]
  marscal:
    pull_policy: never
`,
  );
  run("sh", ["setup.sh"]);
  const settings = join(cwd, ".env");
  const config = readFileSync(settings, "utf8")
    .replace("MARSCAL_PORT=3000", "MARSCAL_PORT=0")
    .replace("MARSCAL_PUBLIC_URL=", "MARSCAL_PUBLIC_URL=https://cal.example.test")
    .replace("MARSCAL_EMAIL_LOGIN_DOMAINS=", "MARSCAL_EMAIL_LOGIN_DOMAINS=example.test")
    .replace("MARSCAL_ADMIN_EMAILS=", `MARSCAL_ADMIN_EMAILS=${admin}`)
    .replace("SMTP_HOST=", "SMTP_HOST=mailpit")
    .replace("SMTP_PORT=587", "SMTP_PORT=1025")
    .replace("SMTP_FROM=", "SMTP_FROM=calendar@example.test");
  writeFileSync(settings, config);
  run("sh", ["setup.sh"]);
  const first = readFileSync(settings);
  run("sh", ["setup.sh"]);
  assert.ok(first.equals(readFileSync(settings)));
  stage = "clean installation and sign in";
  const uid = await book(await start());
  stage = "restart";
  compose("restart", "marscal");
  compose("up", "-d", "--wait", "marscal");
  await verify(probe(port("marscal", "3000"), port("mailpit", "8025")), uid);
  stage = previous ? "upgrade" : "container replacement";
  env.MARSCAL_IMAGE = candidate;
  await verify(await start(), uid);
  stage = "backup";
  compose("stop", "marscal");
  const dump = compose("exec", "-T", "postgres", "pg_dump", "-U", "marscal", "-Fc", "marscal");
  assert.ok(dump.length > 0);
  stage = "restore to an empty volume";
  compose("down", "-v");
  compose("up", "-d", "--wait", "postgres");
  const restore = ["pg_restore", "-U", "marscal", "--exit-on-error", "--no-owner", "-d", "marscal"];
  run("docker", ["compose", "exec", "-T", "postgres", ...restore], dump);
  await verify(await start(), uid);
  console.log("Booking verified after restart, replacement and restore.");
} catch {
  console.error(`Self-hosting failed at: ${stage}`);
  process.exitCode = 1;
} finally {
  stage = "disposable project cleanup";
  try {
    compose("down", "-v");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
