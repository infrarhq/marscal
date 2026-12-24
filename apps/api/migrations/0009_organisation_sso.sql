-- Optional organization-owned SSO settings. A missing active config retains
-- the operator bootstrap provider until an admin explicitly replaces/disables it.
CREATE TABLE sso_configurations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  settings bytea NOT NULL,
  created_by uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '1 day',
  base_revision integer NOT NULL,
  tested_by uuid REFERENCES users ON DELETE SET NULL,
  tested_at timestamptz,
  tested_identity bytea
);
CREATE TABLE authentication_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  active_configuration_id uuid REFERENCES sso_configurations,
  disabled boolean NOT NULL DEFAULT false,
  previous_issuers text[] NOT NULL DEFAULT '{}',
  revision integer NOT NULL DEFAULT 0
);
INSERT INTO authentication_settings (id) VALUES (true);
CREATE TABLE sso_recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  code_hash bytea NOT NULL,
  email citext NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Email sign-in remains available when its owner explicitly links SSO after
-- proving both identities. Existing SSO-only accounts retain that policy.
ALTER TABLE users DROP CONSTRAINT users_email_accounts_have_no_oidc;
ALTER TABLE users ADD COLUMN sso_admitted_at timestamptz;
ALTER TABLE sessions ADD COLUMN oidc_issuer text;
ALTER TABLE sessions ADD COLUMN email_verified_at timestamptz;
ALTER TABLE sessions ADD COLUMN verified_email citext;
-- Existing sessions predate organization-configurable issuers. Preserve their
-- original logout binding using the already-linked identity.
UPDATE sessions s SET oidc_issuer = u.oidc_issuer FROM users u
 WHERE s.user_id = u.id AND s.id_token IS NOT NULL AND s.oidc_issuer IS NULL;
