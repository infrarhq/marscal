import type { AuthenticationOverview, SsoDraftInput, SsoProvider } from "@marscal/contracts";
import { cloudAccess, loadCloudState, requireCloudTeam } from "../cloud.js";
import type { Config } from "../config.js";
import { type Db, type Queryable, type Tx, withTx } from "../db/pool.js";
import { badRequest, conflict, forbidden, HttpError, notFound } from "../lib/errors.js";
import type { SecretBox } from "../lib/secretbox.js";
import { type IdentityClaims, OidcClient } from "./oidc.js";
import { publicIssuer } from "./oidc-http.js";
import { accountExists, provenElsewhere } from "./provision.js";

export type OidcSettings = NonNullable<Config["oidc"]>;
export type OidcMethods = Pick<OidcClient, "start" | "finish" | "endSessionUrl">;
export type OidcFactory = (settings: OidcSettings, callback: string) => OidcMethods;
interface AuthenticationState {
  active_configuration_id: string | null;
  disabled: boolean;
  revision: number;
  previous_issuers: string[];
}
interface Draft {
  id: string;
  settings: Buffer;
  created_by: string;
  expires_at: Date;
  base_revision: number;
  tested_by: string | null;
  tested_at: Date | null;
  tested_identity: Buffer | null;
}
interface Actor {
  id: string;
  email: string;
  auth_kind: string;
  oidc_issuer: string | null;
  oidc_subject: string | null;
}
export interface ActiveSso {
  id: string | null;
  revision: number;
  settings: OidcSettings;
  oidc: OidcMethods;
  previousIssuers: string[];
  source: "environment" | "organisation";
}

const fields = (c: OidcSettings): SsoProvider => ({
  providerName: c.providerName,
  issuer: c.issuer,
  clientId: c.clientId,
  tokenEndpointAuthMethod: c.tokenEndpointAuthMethod ?? "client_secret_post",
  scopes: c.scopes,
  groupsClaim: c.groupsClaim,
  adminGroups: c.adminGroups,
});

export async function requireAddress(q: Queryable) {
  const { rows } = await q.query<{ slug: string }>(
    "SELECT slug FROM organisation_profile WHERE id = true",
  );
  if (!rows[0]?.slug)
    throw conflict(
      "organisation_address_required",
      "Choose your company address in Organization, Company profile first",
    );
}

export class AuthenticationService {
  private readonly clients = new Map<string, OidcMethods>();
  constructor(
    private readonly db: Db,
    private readonly config: Config,
    private readonly box: SecretBox,
    private readonly legacy?: OidcMethods,
    private readonly factory: OidcFactory = (settings, callback) =>
      new OidcClient(settings, callback, true),
  ) {}
  async state(q: Queryable = this.db, lock: "" | "UPDATE" | "SHARE" = "") {
    const { rows } = await q.query<AuthenticationState>(
      `SELECT * FROM authentication_settings WHERE id = true${lock ? ` FOR ${lock}` : ""}`,
    );
    if (!rows[0]) throw new Error("Authentication migration missing");
    return rows[0];
  }
  private client(id: string | null, settings: OidcSettings): OidcMethods {
    if (!id && this.legacy) return this.legacy;
    const key = id ?? "environment";
    let value = this.clients.get(key);
    if (!value) {
      value = id
        ? this.factory(settings, `${this.config.publicUrl}/api/auth/callback`)
        : new OidcClient(settings, `${this.config.publicUrl}/api/auth/callback`);
      if (this.clients.size > 100) this.clients.clear();
      this.clients.set(key, value);
    }
    return value;
  }
  async active(q: Queryable = this.db): Promise<ActiveSso | null> {
    // Without a workspace there is no organisation whose provider could apply.
    if ("workspace" in this.db && !this.db.workspace) return null;
    const state = await this.state(q);
    if (state.disabled) return null;
    let settings = this.config.oidc;
    if (state.active_configuration_id) {
      const { rows } = await q.query<{ settings: Buffer }>(
        "SELECT settings FROM sso_configurations WHERE id = $1",
        [state.active_configuration_id],
      );
      if (!rows[0]) throw new Error("Active SSO configuration missing");
      settings = this.box.openJson<OidcSettings>(rows[0].settings);
    }
    if (!settings) return null;
    return {
      id: state.active_configuration_id,
      revision: state.revision,
      previousIssuers: state.previous_issuers,
      settings,
      oidc: this.client(state.active_configuration_id, settings),
      source: state.active_configuration_id ? "organisation" : "environment",
    };
  }
  recoveryAvailable(email: string) {
    return (
      this.config.emailLogin.enabled &&
      (!this.config.emailLogin.domains.length ||
        this.config.emailLogin.domains.includes(email.toLowerCase().split("@")[1] ?? ""))
    );
  }
  async actor(q: Queryable, id: string, admin = true): Promise<Actor> {
    const { rows } = await q.query<Actor>(
      `SELECT id, email, auth_kind, oidc_issuer, oidc_subject FROM users WHERE id = $1 AND disabled_at IS NULL${admin ? " AND is_admin" : ""} FOR SHARE`,
      [id],
    );
    if (!rows[0]) throw forbidden("An active account is required");
    return rows[0];
  }
  async emailProof(q: Queryable, actorId: string, sessionHash?: Buffer) {
    if (!sessionHash) return false;
    return !!(
      await q.query(
        "SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.user_id = $1 AND s.token_hash = $2 AND s.expires_at > now() AND s.email_verified_at > now() - interval '15 minutes' AND s.verified_email = u.email",
        [actorId, sessionHash],
      )
    ).rowCount;
  }
  async overview(actorId: string, sessionHash?: Buffer): Promise<AuthenticationOverview> {
    const state = await this.state();
    const active = await this.active();
    const actor = await this.actor(this.db, actorId);
    const draft = await this.db.query<Draft>(
      "SELECT * FROM sso_configurations WHERE created_by = $1 AND expires_at > now() AND base_revision = $2 AND id IS DISTINCT FROM $3::uuid ORDER BY created_at DESC LIMIT 1",
      [actorId, state.revision, active?.id ?? null],
    );
    const row = draft.rows[0];
    const available = this.recoveryAvailable(actor.email);
    return {
      active: active
        ? { ...fields(active.settings), id: active.id, secretSet: !!active.settings.clientSecret }
        : null,
      source: active?.source ?? "disabled",
      revision: state.revision,
      canConfigure: cloudAccess(this.config, await loadCloudState(this.db)).teamFeatures,
      callbackUrl: `${this.config.publicUrl}/api/auth/callback`,
      emailRecoveryAvailable: available,
      emailRecoveryReady: available && actor.auth_kind === "email",
      emailVerificationFresh: await this.emailProof(this.db, actorId, sessionHash),
      recoveryEmail: actor.email,
      draft: row
        ? {
            ...fields(this.box.openJson<OidcSettings>(row.settings)),
            id: row.id,
            secretSet: true,
            tested:
              row.tested_by === actorId &&
              !!row.tested_at &&
              row.tested_at.getTime() > Date.now() - 15 * 60_000,
            expiresAt: row.expires_at.toISOString(),
          }
        : null,
    };
  }
  async saveDraft(actorId: string, input: SsoDraftInput) {
    let issuer: string;
    try {
      issuer = publicIssuer(input.issuer.trim()).href;
    } catch {
      throw badRequest(
        "invalid_sso_issuer",
        "Use a publicly reachable HTTPS issuer URL without a query or fragment",
      );
    }
    const scopes = [...new Set(input.scopes.trim().split(/\s+/))];
    if (!scopes.includes("openid") || !scopes.includes("email"))
      throw badRequest("invalid_sso_scopes", "Include the openid and email scopes");
    return withTx(this.db, async (tx) => {
      await loadCloudState(tx, "SHARE");
      await requireCloudTeam(tx, this.config);
      await this.actor(tx, actorId);
      const state = await this.state(tx, "SHARE");
      if (state.revision !== input.revision)
        throw conflict("sso_changed", "Authentication settings changed. Reload and try again");
      const active = await this.active(tx);
      const retained =
        !input.clientSecret && input.secretFromDraftId
          ? (await this.draft(input.secretFromDraftId, actorId, tx)).settings
          : active?.settings;
      const secret =
        input.clientSecret ??
        (retained &&
        new URL(retained.issuer).href === issuer &&
        retained.clientId === input.clientId.trim()
          ? retained.clientSecret
          : undefined);
      if (!secret) throw badRequest("sso_secret_required", "Enter the provider's client secret");
      const settings: OidcSettings = {
        issuer,
        clientId: input.clientId.trim(),
        clientSecret: secret,
        tokenEndpointAuthMethod: input.tokenEndpointAuthMethod,
        providerName: input.providerName.trim(),
        scopes: scopes.join(" "),
        groupsClaim: input.groupsClaim.trim() || "groups",
        adminGroups: [...new Set(input.adminGroups.map((v) => v.trim()).filter(Boolean))],
        allowInsecure: false,
      };
      if (!settings.clientId || !settings.providerName)
        throw badRequest("invalid_sso_settings", "Enter a provider name and client ID");
      const { rows } = await tx.query<{ id: string }>(
        "INSERT INTO sso_configurations (settings, created_by, base_revision) VALUES ($1, $2, $3) RETURNING id",
        [this.box.sealJson(settings), actorId, state.revision],
      );
      return rows[0]?.id;
    });
  }
  async draft(id: string, actorId: string, q: Queryable = this.db) {
    const state = await this.state(q);
    const { rows } = await q.query<Draft>(
      "SELECT * FROM sso_configurations WHERE id = $1 AND created_by = $2 AND expires_at > now()",
      [id, actorId],
    );
    const row = rows[0];
    if (!row || row.base_revision !== state.revision)
      throw conflict(
        "sso_draft_expired",
        "The draft expired or authentication settings changed. Save and test again",
      );
    const settings = this.box.openJson<OidcSettings>(row.settings);
    return { row, settings, oidc: this.client(id, settings), revision: state.revision };
  }
  assertIssuer(settings: OidcSettings, claims: IdentityClaims) {
    if (new URL(claims.issuer).href !== new URL(settings.issuer).href)
      throw new HttpError(
        403,
        "organisation_access_denied",
        "The identity provider issuer did not match",
      );
  }
  private assertIdentity(actor: Actor, claims: IdentityClaims, mailProven = false) {
    const exact = actor.oidc_issuer === claims.issuer && actor.oidc_subject === claims.subject;
    if (
      actor.email.toLowerCase() !== claims.email.toLowerCase() ||
      (!claims.emailVerified && !exact && !mailProven)
    )
      throw badRequest(
        "sso_identity_mismatch",
        "Sign in with your own account and a verified email matching your Marscal account",
      );
  }
  async recordTest(id: string, actorId: string, claims: IdentityClaims, sessionHash?: Buffer) {
    await withTx(this.db, async (tx) => {
      await loadCloudState(tx, "SHARE");
      await requireCloudTeam(tx, this.config);
      await this.state(tx, "SHARE");
      const actor = await this.actor(tx, actorId);
      const draft = await this.draft(id, actorId, tx);
      this.assertIssuer(draft.settings, claims);
      this.assertIdentity(actor, claims, await this.emailProof(tx, actorId, sessionHash));
      if (
        draft.settings.adminGroups.length &&
        !claims.groups.some((g) => draft.settings.adminGroups.includes(g))
      )
        throw badRequest(
          "sso_admin_group_missing",
          "Your test account must belong to an admin group, or leave admin groups empty to manage admins in Marscal",
        );
      const identity = {
        issuer: claims.issuer,
        subject: claims.subject,
        email: claims.email,
        emailVerified: claims.emailVerified,
        groups: claims.groups,
      };
      await tx.query(
        "UPDATE sso_configurations SET tested_by = $2, tested_at = now(), tested_identity = $3 WHERE id = $1",
        [id, actorId, this.box.sealJson(identity)],
      );
    });
  }
  async bindIdentity(
    tx: Tx,
    actorId: string,
    claims: IdentityClaims,
    admin = false,
    sessionHash?: Buffer,
  ) {
    const actor = await this.actor(tx, actorId, admin);
    const mailProven = await this.emailProof(tx, actorId, sessionHash);
    this.assertIdentity(actor, claims, mailProven);
    if (
      this.recoveryAvailable(actor.email) &&
      !mailProven &&
      (actor.oidc_issuer !== claims.issuer || actor.oidc_subject !== claims.subject)
    )
      throw conflict(
        "sso_recovery_required",
        "Verify your email before connecting a new SSO identity",
      );
    const taken = await tx.query(
      "SELECT 1 FROM users WHERE oidc_issuer = $1 AND oidc_subject = $2 AND id <> $3",
      [claims.issuer, claims.subject, actorId],
    );
    if (taken.rowCount)
      throw conflict("sso_identity_in_use", "This company identity belongs to another account");
    await tx.query(
      "UPDATE users SET oidc_issuer = $2, oidc_subject = $3, updated_at = now() WHERE id = $1",
      [actorId, claims.issuer, claims.subject],
    );
  }
  async activate(actorId: string, draftId: string, sessionHash?: Buffer) {
    return withTx(this.db, async (tx) => {
      await loadCloudState(tx, "SHARE");
      await requireCloudTeam(tx, this.config);
      const state = await this.state(tx, "UPDATE");
      const actor = await this.actor(tx, actorId);
      if (
        this.config.cloud &&
        !(
          this.recoveryAvailable(actor.email) &&
          actor.auth_kind === "email" &&
          (await this.emailProof(tx, actorId, sessionHash))
        )
      )
        throw conflict("sso_recovery_required", "Verify email recovery before activating SSO");
      // Members of a shared service reach their provider through the company address.
      if (this.config.cloud?.shared) await requireAddress(tx);
      const draft = await this.draft(draftId, actorId, tx);
      if (
        draft.row.tested_by !== actorId ||
        !draft.row.tested_at ||
        draft.row.tested_at.getTime() < Date.now() - 15 * 60_000 ||
        !draft.row.tested_identity
      )
        throw conflict(
          "sso_test_required",
          "Complete a successful test sign in before activating this provider",
        );
      const claims = this.box.openJson<IdentityClaims>(draft.row.tested_identity);
      await this.bindIdentity(tx, actorId, claims, true, sessionHash);
      const previous = await this.active(tx);
      const issuers = [
        ...new Set([
          ...state.previous_issuers,
          ...(previous ? [previous.settings.issuer, new URL(previous.settings.issuer).href] : []),
        ]),
      ];
      await tx.query(
        "UPDATE authentication_settings SET active_configuration_id = $1, disabled = false, previous_issuers = $2, revision = revision + 1 WHERE id = true",
        [draftId, issuers],
      );
    });
  }
  async disable(actorId: string, sessionHash?: Buffer) {
    await withTx(this.db, async (tx) => {
      await loadCloudState(tx, "SHARE");
      await this.state(tx, "UPDATE");
      const actor = await this.actor(tx, actorId);
      if (
        !this.recoveryAvailable(actor.email) ||
        actor.auth_kind !== "email" ||
        !(await this.emailProof(tx, actorId, sessionHash))
      )
        throw conflict("sso_recovery_required", "Verify email recovery before disabling SSO");
      await tx.query(
        "UPDATE authentication_settings SET active_configuration_id = NULL, disabled = true, revision = revision + 1 WHERE id = true",
      );
    });
  }
  async enableEmailRecovery(actorId: string, email: string, q: Queryable) {
    if (this.config.cloud?.shared && (await provenElsewhere(q, email))) throw accountExists();
    const { rowCount } = await q.query(
      "UPDATE users SET auth_kind = 'email', updated_at = now() WHERE id = $1 AND email = $2 AND disabled_at IS NULL",
      [actorId, email],
    );
    if (!rowCount) throw notFound("Account");
  }
}
