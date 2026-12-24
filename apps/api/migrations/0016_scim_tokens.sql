-- A SCIM token an administrator creates in the app. MARSCAL_SCIM_TOKEN remains the
-- operator's token on dedicated and self-hosted instances. Only the hash is kept.
CREATE TABLE scim_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash  bytea NOT NULL UNIQUE,
  created_by  uuid REFERENCES users ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
