# Authentication

Marscal has no passwords. People sign in with their company provider, a code sent by email,
or both, and can add a passkey or an authenticator app in **Settings → Security**.

## Set up company sign in in the app

Open **Organization → Authentication**. Setup is optional and included in Cloud Team;
self-hosted instances have the same interface without plan restrictions.

1. Verify your recovery email using the code sent to your current address.
   Changes to cloud sign-in require this verification within the last 15 minutes.
2. Create an OpenID Connect web application in your identity provider and register
   the exact callback URL shown in Marscal.
3. Enter the provider name, public HTTPS issuer, client ID and client secret.
   Advanced settings support client secret POST or Basic authentication, scopes,
   a nested groups claim and optional administrator groups. Use the exact group
   claim values, which can be names or IDs. Empty admin groups retain roles managed
   in Marscal. Microsoft Entra needs a tenant-specific issuer and the email scope.
4. Save a draft and test sign-in using your own company account. The test does
   not provision another user or replace your current session. A successful test
   is valid for 15 minutes. Edits require another test.
5. Review and activate. The login button and authentication settings update
   immediately, without changing deployment configuration or restarting.

Secrets are encrypted at rest and never returned through the API. Leaving the
secret blank retains it only for the same issuer and client ID. A tested draft
belongs to its administrator and the current configuration revision; another
administrator's change invalidates it. Disabling SSO explicitly overrides any
operator bootstrap provider and keeps the verified email recovery available.

Existing email users connect company SSO from **Settings → Profile** after a
recent email verification. The provider identity must match their account's
email. This is an explicit link, never an automatic email-account merge. Providers
that do not supply `email_verified` are supported through this mailbox proof.
New users of those providers should accept an email invitation first, then link
SSO. Provider issuer/subject remains the identity key after linking. Microsoft
also advises using stable subject identifiers rather than mutable email claims:
[Microsoft ID token claims](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference).

A newly selected provider with verified email claims can migrate existing SSO
members by the same verified address from a previously configured issuer. Before
changing an issuer or client ID, ask members to enable email recovery. Same-issuer
subject changes require explicit relinking. Reassignment of an email must not
silently transfer an already linked identity to another subject.

On the shared service anyone can open a workspace with a verified email after
accepting the terms. `MARSCAL_WAITLIST_ONLY=true` closes registration: new
identities then need an invitation or their organisation's company sign in.
Invitations and SSO provisioning never select a paid host automatically. If a
Team trial ends, the existing SSO provider continues to work and administrators
can still disable it after verifying recovery; changing its configuration needs
Team access.

The UI supports publicly reachable HTTPS providers. Operator `OIDC_*` settings
remain supported for bootstrapping and private self-hosted providers. Activated
organisation settings take precedence; a failed draft or test leaves the active
provider intact. SCIM provisioning credentials and platform calendar OAuth apps
remain deployment settings.

## Set up company sign in with environment variables

This suits a first installation or a provider on a private network. Settings activated in the
app take precedence. With Authentik:

1. Create an **OAuth2/OpenID Provider**: confidential client, redirect URI
   `https://<marscal>/api/auth/callback`, scopes `openid email profile`. The default profile
   scope already includes a `groups` claim.
2. Create an **Application** for it and set:

   ```sh
   OIDC_ISSUER=https://auth.example.com/application/o/<app-slug>/
   OIDC_CLIENT_ID=...
   OIDC_CLIENT_SECRET=...
   OIDC_PROVIDER_NAME=Authentik
   OIDC_ADMIN_GROUPS=marscal-admins
   ```

Signing out also ends the session at the provider. Add `https://<marscal>/login` as a
post-logout redirect URI.

## Provision people with SCIM

1. Set `MARSCAL_SCIM_TOKEN` to a long random value.
2. In the provider, create a SCIM connection to `https://<marscal>/scim/v2` with that token.
   In Authentik, attach it to the application as a backchannel provider.
3. In Marscal, open **Organization → Advanced → Group mappings** and map groups to teams.

People then exist before their first sign in and are disabled when the provider removes them.

## Sign in with an email code

```sh
MARSCAL_EMAIL_LOGIN=true
MARSCAL_EMAIL_LOGIN_DOMAINS=example.com   # empty allows any address to register
MARSCAL_ADMIN_EMAILS=you@example.com
```

It needs SMTP. With `OIDC_*` also set, the sign in page offers both.
