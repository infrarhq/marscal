-- Run once, as the schema owner, on a fresh shared database. A workspace is
-- one organisation, on Personal or Team, with one or more members. The web
-- process connects as a different role with no DDL or policy bypass rights.
CREATE SCHEMA marscal_shared;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE FUNCTION marscal_shared.current_workspace() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('marscal.workspace',true),'')::uuid
$$;

-- On an empty installation these four rows are only defaults and belong to nobody.
-- Converting an existing organisation selects its new workspace first and keeps them.
DELETE FROM cloud_settings WHERE marscal_shared.current_workspace() IS NULL;
DELETE FROM authentication_settings WHERE marscal_shared.current_workspace() IS NULL;
DELETE FROM organisation_profile WHERE marscal_shared.current_workspace() IS NULL;
DELETE FROM company_profile WHERE marscal_shared.current_workspace() IS NULL;

-- Puts every application table that is not protected yet behind the workspace policy
-- and includes the workspace in its relationships. Upgrades call it again after new
-- base migrations, so a table added later cannot be left open. It refuses a new table
-- that already holds rows, because nothing says whose they are.
CREATE PROCEDURE marscal_shared.secure() LANGUAGE plpgsql AS $$
DECLARE
  tbl record;
  fk record;
  action text;
BEGIN
  FOR tbl IN SELECT tablename AS name FROM pg_tables
      WHERE schemaname='public' AND tablename <> 'schema_migrations'
        AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attname='workspace_id' AND NOT attisdropped
          AND attrelid=format('public.%I',tablename)::regclass)
  LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN workspace_id uuid NOT NULL DEFAULT marscal_shared.current_workspace()',tbl.name);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tbl.name);
    EXECUTE format('CREATE POLICY workspace_only ON public.%I
                    USING (workspace_id = marscal_shared.current_workspace())
                    WITH CHECK (workspace_id = marscal_shared.current_workspace())',tbl.name);
    IF tbl.name IN ('cloud_settings','organisation_profile','company_profile','authentication_settings','instance_settings') THEN
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I, ADD PRIMARY KEY (workspace_id,%I)',
         tbl.name,tbl.name||'_pkey',CASE WHEN tbl.name='instance_settings' THEN 'key' ELSE 'id' END);
    ELSE
      EXECUTE format('CREATE INDEX ON public.%I (workspace_id)',tbl.name);
    END IF;
  END LOOP;

  -- Referential integrity checks bypass RLS. Include the workspace in every
  -- relationship, including nullable references, before accepting any writes.
  FOR tbl IN SELECT DISTINCT f.confrelid::regclass AS target FROM pg_constraint f
     WHERE f.connamespace='public'::regnamespace AND f.contype='f'
       AND NOT EXISTS (SELECT 1 FROM pg_constraint u WHERE u.conrelid=f.confrelid AND u.contype='u'
         AND (SELECT array_agg(attname::text ORDER BY attname) FROM pg_attribute
              WHERE attrelid=u.conrelid AND attnum=ANY(u.conkey))=ARRAY['id','workspace_id'])
  LOOP
    EXECUTE format('ALTER TABLE %s ADD UNIQUE (workspace_id,id)',tbl.target);
  END LOOP;
  FOR fk IN
    SELECT c.conrelid::regclass AS source,c.confrelid::regclass AS target,
      c.conname,c.confdeltype,a.attname,b.attname AS target_column,
      cardinality(c.conkey) AS columns,c.confupdtype,c.condeferrable
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
    JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attnum=c.confkey[1]
    WHERE c.connamespace='public'::regnamespace AND c.contype='f'
      AND NOT EXISTS (SELECT 1 FROM pg_attribute w WHERE w.attrelid=c.conrelid
        AND w.attname='workspace_id' AND w.attnum=ANY(c.conkey))
  LOOP
    IF fk.columns<>1 OR fk.target_column<>'id' OR fk.confupdtype<>'a' OR fk.condeferrable THEN
      RAISE EXCEPTION 'Unsupported relationship %',fk.conname;
    END IF;
    action := CASE fk.confdeltype WHEN 'c' THEN 'CASCADE'
      WHEN 'n' THEN format('SET NULL (%I)',fk.attname)
      WHEN 'a' THEN 'NO ACTION' WHEN 'r' THEN 'RESTRICT' END;
    IF action IS NULL THEN RAISE EXCEPTION 'Unsupported delete action on %',fk.conname; END IF;
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I, ADD CONSTRAINT %I
      FOREIGN KEY (workspace_id,%I) REFERENCES %s(workspace_id,id) ON DELETE %s',
      fk.source,fk.conname,fk.conname,fk.attname,fk.target,action);
  END LOOP;
END $$;
CALL marscal_shared.secure();

-- Names an organisation chooses for itself are unique inside its workspace.
-- Constraint names stay the same, so ON CONFLICT ON CONSTRAINT works in every mode.
DO $$
DECLARE
  item record;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('users','users_scim_external_id_key','scim_external_id'),
    ('users','users_oidc_issuer_oidc_subject_key','oidc_issuer,oidc_subject'),
    ('teams','teams_slug_key','slug'),
    ('routing_forms','routing_forms_slug_key','slug'),
    ('scim_groups','scim_groups_external_id_key','external_id'),
    ('scim_groups','scim_groups_display_name_key','display_name'),
    ('organisation_invitations','organisation_invitations_email_key','email'),
    ('users','users_email_key','email')
  ) AS t(tbl,name,cols)
  LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I, ADD CONSTRAINT %I UNIQUE (workspace_id,%s)',
      item.tbl,item.name,item.name,item.cols);
  END LOOP;
END $$;

-- Email accounts have proved control of their mailbox, so one address has one
-- such account on the service. Accounts that a customer's identity provider or
-- SCIM client asserts prove nothing outside that customer's workspace, and must
-- not reserve or capture somebody else's address.
-- A removed member may start again with a workspace of their own.
CREATE UNIQUE INDEX users_verified_email ON users(email) WHERE auth_kind='email' AND removed_at IS NULL;
-- An identity provider or SCIM client can change a member's address. Nobody proved
-- the new mailbox, so the account goes back to signing in through its organisation.
CREATE FUNCTION marscal_shared.unproven_email() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.email<>OLD.email THEN NEW.auth_kind := 'sso'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER unproven_email BEFORE UPDATE OF email ON users
  FOR EACH ROW EXECUTE FUNCTION marscal_shared.unproven_email();

-- A Stripe object belongs to one organisation.
CREATE UNIQUE INDEX ON cloud_settings(stripe_customer);
CREATE UNIQUE INDEX ON cloud_settings(stripe_order);
CREATE UNIQUE INDEX ON cloud_settings(stripe_checkout);
CREATE UNIQUE INDEX ON cloud_settings(stripe_subscription);

-- People and organisations share the first segment of public links. One registry
-- decides who holds a name, whichever kind claims it first.
CREATE TABLE marscal_shared.public_names (
  name citext PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('user','organisation')),
  workspace_id uuid NOT NULL
);
CREATE INDEX ON marscal_shared.public_names(workspace_id);
CREATE FUNCTION marscal_shared.claim_name() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  old_name citext;
  new_name citext;
  name_kind text := CASE TG_TABLE_NAME WHEN 'users' THEN 'user' ELSE 'organisation' END;
BEGIN
  IF TG_OP<>'INSERT' THEN
    old_name := CASE name_kind WHEN 'user' THEN to_jsonb(OLD)->>'username' ELSE to_jsonb(OLD)->>'slug' END;
  END IF;
  IF TG_OP<>'DELETE' THEN
    new_name := CASE name_kind WHEN 'user' THEN to_jsonb(NEW)->>'username' ELSE to_jsonb(NEW)->>'slug' END;
  END IF;
  IF old_name IS NOT DISTINCT FROM new_name THEN RETURN NULL; END IF;
  IF old_name<>'' THEN
    DELETE FROM marscal_shared.public_names
      WHERE name=old_name AND kind=name_kind AND workspace_id=OLD.workspace_id;
  END IF;
  IF new_name<>'' THEN
    INSERT INTO marscal_shared.public_names(name,kind,workspace_id)
      VALUES (new_name,name_kind,NEW.workspace_id);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER claim_username AFTER INSERT OR UPDATE OF username OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION marscal_shared.claim_name();
CREATE TRIGGER claim_slug AFTER INSERT OR UPDATE OF slug OR DELETE ON organisation_profile
  FOR EACH ROW EXECUTE FUNCTION marscal_shared.claim_name();
-- Names of an organisation that existed before the conversion.
INSERT INTO marscal_shared.public_names(name,kind,workspace_id)
  SELECT username,'user',workspace_id FROM users WHERE username<>''
  UNION ALL SELECT slug,'organisation',workspace_id FROM organisation_profile WHERE slug<>'';

CREATE INDEX ON login_codes(email,created_at DESC);
CREATE INDEX ON jobs(workspace_id,run_at) WHERE done_at IS NULL AND failed_at IS NULL;

-- Only these narrowly defined lookups run outside workspace policies.
-- Authentication and guest tokens are still checked by their original handlers.
CREATE FUNCTION marscal_shared.resolve(kind text, value text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE kind
    WHEN 'session' THEN (SELECT workspace_id FROM sessions WHERE token_hash=decode(value,'hex') AND expires_at>now())
    WHEN 'mfa' THEN (SELECT workspace_id FROM mfa_challenges WHERE token_hash=decode(value,'hex') AND expires_at>now())
    WHEN 'email' THEN (SELECT workspace_id FROM users WHERE email=value::citext AND auth_kind='email' AND removed_at IS NULL)
    WHEN 'workspace' THEN (SELECT workspace_id FROM cloud_settings WHERE workspace_id=value::uuid)
    WHEN 'stripe_checkout' THEN (SELECT workspace_id FROM cloud_settings WHERE stripe_checkout=value)
    WHEN 'stripe_subscription' THEN (SELECT workspace_id FROM cloud_settings WHERE stripe_subscription=value)
    WHEN 'stripe_customer' THEN (SELECT workspace_id FROM cloud_settings WHERE stripe_customer=value)
    WHEN 'username' THEN (SELECT workspace_id FROM marscal_shared.public_names WHERE name=value::citext AND kind='user')
    WHEN 'organisation' THEN (SELECT workspace_id FROM marscal_shared.public_names WHERE name=value::citext AND kind='organisation')
    WHEN 'name' THEN (SELECT workspace_id FROM marscal_shared.public_names WHERE name=value::citext)
    WHEN 'api_key' THEN (SELECT workspace_id FROM api_keys WHERE key_hash=decode(value,'hex') AND (expires_at IS NULL OR expires_at>now()))
    WHEN 'scim' THEN (SELECT workspace_id FROM scim_tokens WHERE token_hash=decode(value,'hex'))
    WHEN 'invitation' THEN (SELECT workspace_id FROM organisation_invitations WHERE id=value::uuid
      AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>now())
    WHEN 'event' THEN (SELECT workspace_id FROM event_types WHERE id=value::uuid)
    WHEN 'booking' THEN (SELECT workspace_id FROM bookings WHERE uid=value)
  END
$$;

CREATE FUNCTION marscal_shared.due(limit_count integer) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT workspace_id FROM (
    SELECT workspace_id FROM jobs WHERE done_at IS NULL AND failed_at IS NULL
      AND run_at<=now() AND (locked_until IS NULL OR locked_until<now())
    ORDER BY run_at,id LIMIT limit_count
  ) t
$$;

CREATE FUNCTION marscal_shared.destinations() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT u.workspace_id FROM users u JOIN booking_hosts h ON h.user_id=u.id AND h.active
    JOIN bookings b ON b.id=h.booking_id AND b.status='accepted' AND b.end_at>now()
    WHERE u.destination_calendar_id IS NOT NULL AND u.disabled_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM booking_references r WHERE r.booking_id=b.id
        AND r.calendar_id=u.destination_calendar_id AND r.pending_link_id IS NULL)
$$;

CREATE FUNCTION marscal_shared.prune() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  DELETE FROM sessions WHERE expires_at<=now();
  DELETE FROM login_codes WHERE created_at<now()-interval '1 day';
  DELETE FROM mfa_challenges WHERE expires_at<=now();
  DELETE FROM jobs WHERE done_at<now()-interval '14 days' OR failed_at<now()-interval '60 days';
  DELETE FROM webhook_deliveries WHERE created_at<now()-interval '30 days';
$$;
REVOKE ALL ON ALL ROUTINES IN SCHEMA marscal_shared FROM PUBLIC;
