-- Team access an operator grants to one organisation, without a subscription.
ALTER TABLE cloud_settings ADD COLUMN team_access_until timestamptz;

-- Who accepted which version of the service documents, and when. The address is a
-- copy: the record outlives a later change of the account.
CREATE TABLE terms_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  email citext NOT NULL,
  version text NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now()
);
