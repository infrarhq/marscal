// Validate the effective Compose environment, including shell overrides, before migrations.
const env = process.env;

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function list(value) {
  return (value ?? "")
    .toLowerCase()
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function https(value) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash;
}

const origin = env.MARSCAL_PUBLIC_URL;
check(https(origin) && new URL(origin).origin === origin, "Use an HTTPS origin without a path");
check(env.SMTP_HOST?.trim() && env.SMTP_FROM?.trim(), "Set SMTP_HOST and SMTP_FROM");
const port = Number(env.SMTP_PORT);
check(Number.isInteger(port) && port > 0 && port <= 65535, "Invalid SMTP_PORT");
check(["true", "false"].includes(env.SMTP_SECURE), "Set SMTP_SECURE to true or false");
check(
  Boolean(env.SMTP_USER) === Boolean(env.SMTP_PASSWORD),
  "Set both SMTP credentials or neither",
);

const video = env.MARSCAL_VIDEO_URL_TEMPLATE;
check(!video || video.includes("{uuid}"), "MARSCAL_VIDEO_URL_TEMPLATE must contain {uuid}");

for (const name of ["MARSCAL_COOKIE_SECRET", "MARSCAL_METRICS_TOKEN"]) {
  check(/^[a-f0-9]{64}$/.test(env[name]), `Restore the generated ${name}`);
}
const key = env.MARSCAL_ENCRYPTION_KEY ?? "";
check(Buffer.from(key, "base64").length === 32, "Restore the original MARSCAL_ENCRYPTION_KEY");

check(["true", "false"].includes(env.MARSCAL_EMAIL_LOGIN), "Invalid MARSCAL_EMAIL_LOGIN");
const email = env.MARSCAL_EMAIL_LOGIN === "true";
check(email || env.OIDC_ISSUER, "Enable email sign in or configure OIDC");
if (email) {
  const domains = list(env.MARSCAL_EMAIL_LOGIN_DOMAINS);
  const admins = list(env.MARSCAL_ADMIN_EMAILS);
  check(
    domains.length && admins.length,
    "Set MARSCAL_EMAIL_LOGIN_DOMAINS and MARSCAL_ADMIN_EMAILS",
  );
  for (const address of admins) {
    check(
      /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address) && domains.includes(address.split("@")[1]),
      "Each administrator needs a mailbox in an allowed domain",
    );
  }
}
if (env.OIDC_ISSUER || env.OIDC_CLIENT_ID || env.OIDC_CLIENT_SECRET || env.OIDC_ADMIN_GROUPS) {
  check(https(env.OIDC_ISSUER), "Set an HTTPS OIDC_ISSUER");
  check(env.OIDC_CLIENT_ID?.trim() && env.OIDC_CLIENT_SECRET?.trim(), "Set both OIDC credentials");
  check(list(env.OIDC_ADMIN_GROUPS).length, "Set explicit OIDC_ADMIN_GROUPS");
}
