import { MAX_IMAGE_BYTES, MAX_IMAGE_SIDE } from "@marscal/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readPicture } from "./lib/images.js";
import {
  client,
  createHarness,
  databaseAvailable,
  type Harness,
  upcomingMonday,
} from "./test/harness.js";
import { jpeg, png, sendPicture, webp } from "./test/pictures.js";

describe("what a picture is", () => {
  it("reads the type and the size from the bytes", () => {
    const size = { width: 320, height: 200 };
    expect(readPicture(png(320, 200))).toEqual({ type: "image/png", ...size });
    expect(readPicture(jpeg(320, 200))).toEqual({ type: "image/jpeg", ...size });
    for (const kind of ["VP8 ", "VP8L", "VP8X"] as const)
      expect(readPicture(webp(kind, 320, 200)), kind).toEqual({ type: "image/webp", ...size });
  });

  it("knows nothing else, also when the file is cut or damaged", () => {
    for (const text of [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      "GIF89a and then some more bytes to be long enough",
      "<!doctype html><title>Not a picture at all</title>",
    ])
      expect(readPicture(Buffer.from(text)), text).toBeNull();
    for (const whole of [png(9, 9), jpeg(9, 9), webp("VP8X", 9, 9)])
      for (let n = 0; n < whole.length; n++)
        expect(() => readPicture(whole.subarray(0, n))).not.toThrow();
    // A segment that claims no length, and one that claims to go on after the end.
    expect(
      readPicture(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60)])),
    ).toBeNull();
    expect(
      readPicture(Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(60, 0xff)])),
    ).toBeNull();
  });
});

describe.skipIf(!(await databaseAvailable()))("photos and the company logo", () => {
  let h: Harness;
  let adminCookie: string;
  let memberCookie: string;
  let admin: ReturnType<typeof client>;
  let member: ReturnType<typeof client>;
  const guest = () => client(h);
  const stored = async () =>
    (await h.db.query("SELECT count(*)::int AS n FROM images")).rows[0].n as number;

  beforeAll(async () => {
    h = await createHarness();
    adminCookie = await h.login({
      subject: "owner",
      email: "owner@example.com",
      groups: ["marscal-admins"],
    });
    memberCookie = await h.login({ subject: "ada", email: "ada@example.com" });
    admin = client(h, adminCookie);
    member = client(h, memberCookie);
  });
  afterAll(() => h?.close());

  it("lets every member set, change and remove their own photo", async () => {
    expect((await member("GET", "/api/me")).body.image).toBeNull();
    const first = await sendPicture(h, memberCookie, "/api/me/photo", png(512, 512));
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.image).toMatch(/^\/api\/public\/images\/[0-9a-f-]{36}$/);

    const second = await sendPicture(
      h,
      memberCookie,
      "/api/me/photo",
      jpeg(400, 400),
      "image/jpeg",
    );
    expect(second.body.image).not.toBe(first.body.image);
    expect(await stored()).toBe(1);
    expect((await guest()("GET", first.body.image)).status).toBe(404);

    const removed = await member("DELETE", "/api/me/photo");
    expect(removed.status).toBe(200);
    expect(removed.body.image).toBeNull();
    expect((await member("DELETE", "/api/me/photo")).status).toBe(200);
    expect(await stored()).toBe(0);
  });

  it("serves a picture to everybody, as a picture and nothing else", async () => {
    const content = png(64, 64, 5000);
    const { image } = (await sendPicture(h, memberCookie, "/api/me/photo", content)).body;
    const res = await h.app.inject({ method: "GET", url: image });
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(content)).toBe(true);
    expect(res.headers).toMatchObject({
      "content-type": "image/png",
      "cache-control": "public, max-age=31536000, immutable",
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "cross-origin",
    });
    expect((await guest()("GET", "/api/public/images/none")).status).toBe(400);
  });

  it("refuses what is not a small PNG, JPEG or WebP picture, and keeps the one before", async () => {
    const before = (await member("GET", "/api/me")).body.image;
    const send = (content: Buffer, type?: string) =>
      sendPicture(h, memberCookie, "/api/me/photo", content, type);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"></svg>');
    expect(await send(svg, "image/svg+xml")).toMatchObject({ status: 415 });
    expect(await send(svg)).toMatchObject({ status: 400, body: { error: "invalid_image" } });
    expect(await send(Buffer.alloc(0))).toMatchObject({ status: 400 });
    expect(await send(png(MAX_IMAGE_SIDE + 1, 10))).toMatchObject({
      status: 400,
      body: { error: "image_size" },
    });
    expect(await send(png(0, 10))).toMatchObject({ status: 400 });
    expect(await send(png(10, 10, MAX_IMAGE_BYTES + 1))).toMatchObject({ status: 413 });
    expect((await send(png(10, 10, MAX_IMAGE_BYTES))).status).toBe(200);
    expect((await member("PUT", "/api/me/photo", { image: "x" })).status).toBe(415);
    expect((await sendPicture(h, undefined, "/api/me/photo", png(9, 9))).status).toBe(401);
    // Other routes still read JSON only.
    expect((await sendPicture(h, memberCookie, "/api/me", png(9, 9))).status).not.toBe(200);
    expect((await member("GET", "/api/me")).body.image).not.toBe(before);
    expect(await stored()).toBe(1);
  });

  it("lets only administrators change the company logo, from the web app", async () => {
    const url = "/api/organisation/logo";
    expect((await sendPicture(h, memberCookie, url, png(300, 80))).status).toBe(403);
    expect((await member("DELETE", url)).status).toBe(403);
    const { key } = (await admin("POST", "/api/api-keys", { name: "logo" })).body;
    expect((await client(h, key)("DELETE", url)).status).toBe(403);

    const set = await sendPicture(h, adminCookie, url, png(300, 80));
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect((await admin("GET", "/api/organisation")).body).toEqual(set.body);
    // The form that is open next to it still saves.
    const { revision } = set.body;
    const saved = await admin("PUT", "/api/organisation", { name: "Example", slug: "", revision });
    expect(saved.body.logo).toBe(set.body.logo);
    const audit = (await admin("GET", "/api/admin/audit")).body;
    expect(audit[0].actor.image).toBeNull();
    expect(audit.map((a: { action: string }) => a.action)).toContain("organisation.logo");
  });

  it("shows the photo and the logo on the public pages and to colleagues", async () => {
    const { image, id } = (await member("GET", "/api/me")).body;
    const { logo } = (await admin("GET", "/api/organisation")).body;
    const event = await member("POST", "/api/event-types", {
      slug: "intro",
      title: "Intro",
      durationMinutes: 30,
    });
    expect(event.status).toBe(201);
    expect((await guest()("GET", "/api/public/users/ada")).body).toMatchObject({
      image,
      organizationLogo: logo,
    });
    expect((await guest()("GET", "/api/public/users/ada/intro")).body).toMatchObject({
      owner: { name: "ada", image },
      hosts: [{ name: "ada", image }],
      organizationLogo: logo,
    });
    const day = upcomingMonday();
    const slots = await guest()(
      "GET",
      `/api/public/slots?eventTypeId=${event.body.id}&start=${day}T00:00:00Z&end=${day}T23:00:00Z`,
    );
    const booked = await guest()("POST", "/api/public/bookings", {
      eventTypeId: event.body.id,
      start: slots.body.slots[0].start,
      attendee: { name: "Guest", email: "guest@external.test", timezone: "UTC" },
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const { uid, manageToken } = booked.body;
    const view = await guest()("GET", `/api/public/bookings/${uid}?token=${manageToken}`);
    expect(view.body.hosts).toEqual([{ name: "ada", image }]);
    expect(view.body.organizationLogo).toBe(logo);
    expect((await member("GET", `/api/bookings/${uid}`)).body.hosts[0].user.image).toBe(image);

    const team = (await admin("POST", "/api/teams", { name: "Sales", slug: "sales" })).body;
    await admin("PUT", `/api/teams/${team.id}/members/${id}`, { role: "member" });
    const people = (await admin("GET", `/api/teams/${team.id}/members`)).body;
    expect(people.find((m: { user: { id: string } }) => m.user.id === id).user.image).toBe(image);
    expect((await guest()("GET", "/api/public/teams/sales")).body).toMatchObject({
      image: null,
      organizationLogo: logo,
    });
    const form = await admin("POST", "/api/routing-forms", {
      slug: "contact",
      name: "Contact",
      fields: [],
      routes: [],
      fallback: { type: "message", message: "Thanks" },
    });
    expect(form.status, JSON.stringify(form.body)).toBe(201);
    expect((await guest()("GET", "/api/public/forms/contact")).body.organizationLogo).toBe(logo);
    for (const url of ["/api/users", "/api/admin/users"]) {
      const users = (await admin("GET", url)).body;
      expect(users.find((u: { id: string }) => u.id === id).image, url).toBe(image);
    }
  });

  it("puts the logo in emails about bookings, and in no email about an account", async () => {
    const { logo } = (await admin("GET", "/api/organisation")).body;
    expect((await member("GET", "/api/me")).body).toMatchObject({
      organisationName: "Example",
      organisationLogo: logo,
    });
    const url = `${h.config.publicUrl}${logo}`;
    // 300 by 80 pixels, scaled to the height of 40.
    const own = `<img src="${url}" width="150" height="40" alt="Example"`;
    const { id } = (await member("GET", "/api/event-types")).body[0];
    const workflow = await member("POST", "/api/workflows", {
      name: "Thanks",
      trigger: "booked",
      action: "email_attendees",
      subject: "Thanks",
      body: "See you soon",
      eventTypeIds: [id],
    });
    expect(workflow.status, JSON.stringify(workflow.body)).toBe(201);
    await h.drain();
    h.mailer.sent.length = 0;
    const day = upcomingMonday();
    const slots = await guest()(
      "GET",
      `/api/public/slots?eventTypeId=${id}&start=${day}T00:00:00Z&end=${day}T23:00:00Z`,
    );
    const booked = await guest()("POST", "/api/public/bookings", {
      eventTypeId: id,
      start: slots.body.slots.at(-1).start,
      attendee: { name: "Guest", email: "guest@external.test", timezone: "UTC" },
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    await h.drain();
    // The guest's and the host's confirmation, and the workflow.
    expect(h.mailer.sent).toHaveLength(3);
    for (const mail of h.mailer.sent) {
      expect(mail.html, mail.subject).toContain(own);
      expect(mail.html, mail.subject).not.toContain("logo-email.png");
      expect(mail.text, mail.subject).toContain("Sent by Example through Marscal");
    }

    h.mailer.sent.length = 0;
    await guest()("POST", "/api/auth/email/start", { email: "owner@example.com" });
    await h.drain();
    expect(h.mailer.sent).toHaveLength(1);
    expect(h.mailer.sent[0]?.html).toContain("/brand/logo-email.png");
    expect(h.mailer.sent[0]?.html).not.toContain(logo);
  });

  it("deletes the photo of a member who is removed", async () => {
    const { image, id } = (await member("GET", "/api/me")).body;
    expect((await guest()("GET", image)).status).toBe(200);
    expect((await admin("DELETE", `/api/admin/users/${id}`)).status).toBe(204);
    expect((await guest()("GET", image)).status).toBe(404);
    const { logo } = (await admin("GET", "/api/organisation")).body;
    expect((await guest()("GET", logo)).status).toBe(200);
    expect((await admin("DELETE", "/api/organisation/logo")).body.logo).toBeNull();
    expect(await stored()).toBe(0);
  });
});
