-- Cloud state belongs to this isolated organisation instance. Self-hosting ignores it.
CREATE TABLE cloud_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  billing_interval text NOT NULL DEFAULT 'month' CHECK (billing_interval IN ('month', 'year')),
  revision integer NOT NULL DEFAULT 0,
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  personal_host_id uuid REFERENCES users(id) ON DELETE SET NULL
);
INSERT INTO cloud_settings (id) VALUES (true);

CREATE TABLE cloud_hosts (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE cloud_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  member_ids uuid[] NOT NULL,
  billing_interval text NOT NULL CHECK (billing_interval IN ('month', 'year')),
  access_status text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes'
);

-- Re-enabling a deprovisioned identity must never silently restore a paid seat.
CREATE FUNCTION remove_disabled_cloud_host() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.disabled_at IS NOT NULL AND OLD.disabled_at IS NULL THEN
    DELETE FROM cloud_hosts WHERE user_id = NEW.id;
    UPDATE cloud_settings SET revision = revision + 1 WHERE id = true;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER users_cloud_deprovision AFTER UPDATE OF disabled_at ON users
  FOR EACH ROW EXECUTE FUNCTION remove_disabled_cloud_host();
