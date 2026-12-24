export default {
  "auth.clientIdHint":
    "If you change the client ID, existing SSO members may need to reconnect. Ask them to turn on email recovery first.",
  "login.error.sso_email_claim_missing":
    "Your company provider did not return an email address. Contact your administrator.",

  "auth.clientAuthMethod": "Client authentication method",
  "auth.clientAuthHint":
    "Use the method configured for this application in your identity provider.",
  "auth.verifiedHint":
    "If the provider does not verify email addresses, invite people by email first. They can verify their email and connect company SSO in Settings.",
  "auth.error.sso_email_claim_missing":
    "Configure the provider to return an email claim and include the email scope.",
  "login.error.sso_email_verification_required":
    "Sign in by email first. In Settings, verify your email and connect company SSO.",
  "login.error.email_in_use":
    "Sign in with your existing method, then connect company SSO in Settings using the same email address.",

  "auth.recovery.freshHint":
    "Changes to company sign in need an email verification from the last 15 minutes.",
  "admin.tab.authentication": "Authentication",
  "auth.loadError": "Could not load the authentication settings",
  "auth.title": "Company sign in",
  "auth.description":
    "Single sign on for your organisation with OpenID Connect. Works with Authentik, Microsoft Entra, Okta, Keycloak and other OIDC providers.",
  "auth.status": "Status",
  "auth.status.active": "Active · {provider}",
  "auth.status.none": "Not configured",
  "auth.draft": "Draft",
  "auth.draft.tested": "{provider} · tested, ready to activate",
  "auth.draft.untested": "{provider} · not tested yet",
  "auth.optional":
    "Setup is optional. Email sign in stays available for accounts with email recovery turned on.",
  "auth.configure": "Set up SSO",
  "auth.instructions":
    "Create an OpenID Connect application in your identity provider and register the callback URL. Copy its issuer, client ID and client secret here. Then save a draft, test your own sign in and activate it.",
  "auth.callback": "Callback URL",
  "auth.callbackHint": "Register this exact URL as an allowed redirect URI in your provider.",
  "auth.copyCallback": "Copy callback URL",
  "auth.provider": "Provider name",
  "auth.issuer": "Issuer URL",
  "auth.issuerHint":
    "The provider’s public HTTPS issuer, not its login page or the URL of its discovery document.",
  "auth.clientId": "Client ID",
  "auth.secret": "Client secret",
  "auth.secretHint": "The secret is encrypted and never shown again.",
  "auth.secretKeep":
    "Leave empty to keep the saved secret for the same issuer and client ID. Enter a new secret when you change either.",
  "auth.advanced": "Advanced settings",
  "auth.scopes": "Scopes",
  "auth.groupsClaim": "Groups claim",
  "auth.adminGroups": "Administrator groups",
  "auth.adminGroupsHint":
    "Group names separated by commas. Leave empty to manage administrators in Marscal. If set, your test account must belong to one of these groups.",
  "auth.steps": "Steps to turn on SSO",
  "auth.step.save": "Save a draft",
  "auth.step.saveHint": "Fill in the provider details, then save them as a draft.",
  "auth.step.saved": "Draft saved. The current sign in setup stays active until you activate it.",
  "auth.step.saveActive":
    "To change or test the active provider, save its settings as a new draft.",
  "auth.step.unsaved": "You have unsaved changes.",
  "auth.step.test": "Test your sign in",
  "auth.step.activate": "Activate",
  "auth.step.activateHint": "Company sign in switches to this provider right away.",
  "auth.reason.saveFirst": "Save the draft first",
  "auth.reason.testFirst": "Test your sign in first",
  "auth.reason.recoveryFirst": "Verify your email recovery first",
  "auth.reason.noChanges": "No changes to save",
  "auth.save": "Save draft",
  "auth.saved": "Draft saved",
  "auth.test": "Test sign in",
  "auth.activate": "Activate SSO",
  "auth.testPassed": "Test passed. You can activate this provider.",
  "auth.testNeeded": "Test sign in before you activate it.",
  "auth.testHint":
    "The test brings you back here and keeps the current sign in setup active. A result is valid for 15 minutes.",
  "auth.activateTitle": "Activate this SSO provider?",
  "auth.activateReview":
    "Company sign in uses the tested provider immediately. Existing SSO members can reconnect with the same verified email address. Your verified email recovery stays available.",
  "auth.activated": "Company SSO is active",
  "auth.disabled": "Company SSO is turned off",
  "auth.disable": "Disable SSO",
  "auth.disableTitle": "Disable company SSO",
  "auth.disableHint": "Verify your email recovery before you disable SSO.",
  "auth.disableReview":
    "New company SSO sign ins stop. Existing sessions stay active. Other SSO members need email recovery to sign in without the provider.",
  "auth.teamRequiredTitle": "Included in Team",
  "auth.teamRequired":
    "SSO setup is part of the Team plan. Start the optional trial in Billing to set it up. A provider you already use keeps working after a trial ends.",
  "auth.recovery.title": "Email recovery",
  "auth.recovery.description":
    "Verify {email} so you can still sign in when your SSO provider is unavailable.",
  "auth.recovery.ready": "Email recovery is ready at {email}.",
  "auth.recovery.unavailable": "Email recovery is unavailable for this address.",
  "auth.recovery.start": "Verify recovery email",
  "auth.recovery.resend": "Send a new code",
  "auth.recovery.code": "Verification code",
  "auth.recovery.sent": "Enter the 6 digit code sent to {email}. It expires in 10 minutes.",
  "auth.recovery.verify": "Confirm email recovery",
  "auth.account.title": "Company SSO",
  "auth.account.connected": "Your account is connected to {provider}.",
  "auth.account.description":
    "Connect your account to {provider}: sign in with your company identity that uses the same verified email.",
  "auth.account.connect": "Connect company SSO",
  "auth.error.generic":
    "SSO verification failed. Check the provider settings and try again. Your current sign in setup is unchanged.",
  "auth.error.identity":
    "Use your own company account with the same verified email as your Marscal account.",
  "auth.error.invalid_sso_issuer":
    "Enter a publicly reachable HTTPS issuer URL without a query or fragment.",
  "auth.error.invalid_sso_scopes": "Include the openid and email scopes.",
  "auth.error.sso_secret_required": "Enter a client secret for this issuer and client ID.",
  "auth.error.sso_changed":
    "The authentication settings changed. Reload and save your draft again.",
  "auth.error.sso_draft_expired": "The draft expired or the settings changed. Save and test again.",
  "auth.error.sso_connection_failed":
    "Could not connect to the provider. Check its issuer, credentials and registered callback URL.",
  "auth.error.sso_identity_mismatch":
    "Use your own company account with the same verified email as your Marscal account.",
  "auth.error.sso_identity_in_use":
    "This company identity is already connected to another account.",
  "auth.error.sso_admin_group_missing":
    "Your test account must belong to an administrator group. You can also leave administrator groups empty to manage roles in Marscal.",
  "auth.error.sso_recovery_required": "Verify your email recovery before changing company sign in.",
  "auth.error.sso_test_required":
    "Complete a successful test sign in before activating this provider.",
  "auth.error.invalid_code": "The code is incorrect or expired.",
  "auth.error.too_many_attempts": "Too many incorrect attempts. Request a new code.",
  "auth.error.rate_limited": "Wait a little before requesting another code.",
  "auth.error.email_recovery_unavailable": "Email recovery is unavailable for this address.",
  "auth.error.organisation_access_denied":
    "The provider returned an unexpected identity. Check its issuer and account settings.",
  "overview.setup.sso.title": "Connect company SSO",
  "overview.setup.sso.body":
    "Optional. Add your identity provider, test sign in and activate it when ready.",
  "overview.setup.sso.action": "Configure",
  "auth.error.organisation_address_required":
    "Choose your company address in Company profile first. Members use it to sign in.",
  "auth.error.account_exists":
    "This email already signs in to another organisation, so it cannot be used for recovery here.",
  "auth.scim.title": "Provisioning",
  "auth.scim.description":
    "Let your identity provider add, update and disable people with SCIM 2.0.",
  "auth.scim.url": "SCIM URL",
  "auth.scim.token": "Token",
  "auth.scim.tokenHint": "Copy it now. It is not shown again.",
  "auth.scim.copy": "Copy",
  "auth.scim.create": "Create token",
  "auth.scim.replace": "Replace token",
  "auth.scim.replaceReview": "The current token stops working right away.",
  "auth.scim.revoke": "Turn off",
  "auth.scim.revokeReview":
    "Your identity provider can no longer update people here. Existing members keep their access.",
  "auth.scim.on": "On",
  "auth.scim.off": "Off",
} as const;
