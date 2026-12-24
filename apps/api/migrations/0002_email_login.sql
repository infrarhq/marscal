-- Passwordless email sign in with optional second factors (passkeys, TOTP).
-- SSO accounts keep following their identity provider; second factors apply
-- to email accounts only.

ALTER TABLE users
  ADD COLUMN auth_kind text NOT NULL DEFAULT 'sso' CHECK (auth_kind IN ('sso', 'email')),
  -- "Add a passkey" suggestion dismissed by the user.
  ADD COLUMN mfa_suggestion_dismissed_at timestamptz,
  ADD CONSTRAINT users_email_accounts_have_no_oidc CHECK (auth_kind = 'sso' OR oidc_issuer IS NULL);

-- One-time sign in codes. Only an HMAC of the code is kept; a new code
-- replaces the previous ones for the same address.
CREATE TABLE login_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       citext NOT NULL,
  code_hash   bytea NOT NULL,
  attempts    smallint NOT NULL DEFAULT 0,
  ip          inet,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_codes_email_idx ON login_codes (email, created_at DESC);

-- Second step of a sign in: the email code was right and the account has a
-- second factor. The browser holds the token, the database its hash.
CREATE TABLE mfa_challenges (
  token_hash          bytea PRIMARY KEY,
  user_id             uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  return_to           text NOT NULL DEFAULT '/',
  webauthn_challenge  text,
  attempts            smallint NOT NULL DEFAULT 0,
  expires_at          timestamptz NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mfa_challenges_user_idx ON mfa_challenges (user_id);

CREATE TABLE user_totp (
  user_id         uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  -- Sealed with MARSCAL_ENCRYPTION_KEY.
  secret          bytea NOT NULL,
  -- Null while the user has not entered a first code.
  confirmed_at    timestamptz,
  -- Last accepted 30 second step, so a code cannot be replayed.
  last_used_step  bigint,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE passkeys (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  credential_id  text NOT NULL UNIQUE,
  public_key     bytea NOT NULL,
  counter        bigint NOT NULL DEFAULT 0,
  transports     text[] NOT NULL DEFAULT '{}',
  backed_up      boolean NOT NULL DEFAULT false,
  name           text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_used_at   timestamptz
);
CREATE INDEX passkeys_user_idx ON passkeys (user_id);

CREATE TABLE recovery_codes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  code_hash  bytea NOT NULL,
  used_at    timestamptz
);
CREATE INDEX recovery_codes_user_idx ON recovery_codes (user_id);
