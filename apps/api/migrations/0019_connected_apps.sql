-- Apps such as Claude and ChatGPT that a person lets use Marscal, at /mcp.
CREATE TABLE oauth_grants (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  -- The https address of the document that describes the app.
  client_id     text NOT NULL,
  client_name   text NOT NULL,
  scopes        text[] NOT NULL,
  -- Changes made in the hour that starts at writes_since.
  writes        integer NOT NULL DEFAULT 0,
  writes_since  timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX oauth_grants_user_idx ON oauth_grants (user_id);
CREATE TRIGGER oauth_grants_current_user BEFORE INSERT ON oauth_grants
  FOR EACH ROW EXECUTE FUNCTION require_current_member();

-- Only hashes are kept. A used refresh token stays until it expires, to notice a copy.
CREATE TABLE oauth_tokens (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grant_id        uuid NOT NULL REFERENCES oauth_grants ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('code', 'access', 'refresh')),
  token_hash      bytea NOT NULL UNIQUE,
  redirect_uri    text,
  code_challenge  text,
  used_at         timestamptz,
  expires_at      timestamptz NOT NULL,
  CHECK (kind <> 'code' OR (redirect_uri IS NOT NULL AND code_challenge IS NOT NULL))
);
CREATE INDEX oauth_tokens_grant_idx ON oauth_tokens (grant_id);
CREATE INDEX oauth_tokens_expires_idx ON oauth_tokens (expires_at);
