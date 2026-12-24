import * as client from "openid-client";
import type { Config } from "../config.js";
import { badRequest } from "../lib/errors.js";
import { oidcPublicFetch, publicEndpoint } from "./oidc-http.js";

export interface PendingLogin {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
  /** Shared service: the organisation this sign in started from. */
  workspace?: string;
  ssoRevision?: number;
  configurationId?: string | null;
  purpose?: "configure" | "link";
  actorId?: string;
  sessionHash?: string;
}

export interface IdentityClaims {
  issuer: string;
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string;
  preferredUsername: string | undefined;
  groups: string[];
  /** Raw ID token, kept for RP-initiated logout. */
  idToken: string | undefined;
}

/** Reads a claim by dot path, so nested claims like `realm_access.roles` work. */
function claimAt(claims: Record<string, unknown>, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (v, key) => (v && typeof v === "object" ? (v as Record<string, unknown>)[key] : undefined),
      claims,
    );
}

function asGroups(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((g): g is string => typeof g === "string");
  if (typeof value === "string") return [value];
  return [];
}

/**
 * Authorization code flow with PKCE against any OIDC provider (Authentik,
 * Keycloak, Zitadel...). Discovery is lazy so the API boots while the IdP is down.
 */
export class OidcClient {
  private configuration: Promise<client.Configuration> | undefined;

  constructor(
    private readonly cfg: NonNullable<Config["oidc"]>,
    private readonly redirectUri: string,
    private readonly publicOnly = false,
  ) {}

  private config(): Promise<client.Configuration> {
    this.configuration ??= client
      .discovery(
        new URL(this.cfg.issuer),
        this.cfg.clientId,
        this.cfg.clientSecret,
        this.cfg.tokenEndpointAuthMethod === "client_secret_basic"
          ? client.ClientSecretBasic(this.cfg.clientSecret)
          : undefined,
        {
          ...(this.publicOnly ? { [client.customFetch]: oidcPublicFetch, timeout: 10 } : {}),
          execute: this.cfg.allowInsecure ? [client.allowInsecureRequests] : [],
        },
      )
      .catch((err) => {
        this.configuration = undefined; // retry discovery on the next login
        throw err;
      });
    return this.configuration;
  }

  async start(returnTo: string): Promise<{ url: URL; pending: PendingLogin }> {
    const config = await this.config();
    if (this.publicOnly) publicEndpoint(config.serverMetadata().authorization_endpoint ?? "");
    const pending: PendingLogin = {
      state: client.randomState(),
      nonce: client.randomNonce(),
      verifier: client.randomPKCECodeVerifier(),
      returnTo,
    };
    const url = client.buildAuthorizationUrl(config, {
      redirect_uri: this.redirectUri,
      scope: this.cfg.scopes,
      state: pending.state,
      nonce: pending.nonce,
      code_challenge: await client.calculatePKCECodeChallenge(pending.verifier),
      code_challenge_method: "S256",
    });
    return { url, pending };
  }

  async finish(callbackUrl: URL, pending: PendingLogin): Promise<IdentityClaims> {
    const config = await this.config();
    const tokens = await client.authorizationCodeGrant(config, callbackUrl, {
      pkceCodeVerifier: pending.verifier,
      expectedState: pending.state,
      expectedNonce: pending.nonce,
      idTokenExpected: true,
    });
    const idClaims = tokens.claims();
    if (!idClaims) throw new Error("provider returned no ID token");
    // Providers differ on what goes in the ID token; userinfo fills the gaps.
    const userinfo = config.serverMetadata().userinfo_endpoint
      ? await client.fetchUserInfo(config, tokens.access_token, idClaims.sub)
      : {};
    const claims: Record<string, unknown> = { ...userinfo, ...idClaims };
    const email = typeof claims.email === "string" ? claims.email : undefined;
    if (!email)
      throw badRequest(
        "sso_email_claim_missing",
        "Configure the provider to return an email claim and include the email scope",
      );
    const name = typeof claims.name === "string" && claims.name ? claims.name : email;
    return {
      issuer: idClaims.iss,
      subject: idClaims.sub,
      email,
      emailVerified:
        claims.email_verified === true ||
        (this.cfg.trustEmail === true && claims.email_verified === undefined),
      name,
      preferredUsername:
        typeof claims.preferred_username === "string" ? claims.preferred_username : undefined,
      groups: asGroups(claimAt(claims, this.cfg.groupsClaim)),
      idToken: tokens.id_token,
    };
  }

  /** Provider logout URL (RP-initiated logout), when the provider supports it. */
  async endSessionUrl(
    idToken: string | null,
    postLogoutRedirectUri: string,
  ): Promise<string | null> {
    try {
      const config = await this.config();
      if (!config.serverMetadata().end_session_endpoint) return null;
      const params: Record<string, string> = { post_logout_redirect_uri: postLogoutRedirectUri };
      if (idToken) params.id_token_hint = idToken;
      return client.buildEndSessionUrl(config, params).href;
    } catch {
      return null;
    }
  }
}
