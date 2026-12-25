-- The address of a picture selects its workspace: guests see it without signing in.
CREATE OR REPLACE FUNCTION marscal_shared.resolve(kind text, value text) RETURNS uuid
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
    WHEN 'app' THEN (SELECT workspace_id FROM oauth_tokens WHERE token_hash=decode(value,'hex') AND expires_at>now())
    WHEN 'scim' THEN (SELECT workspace_id FROM scim_tokens WHERE token_hash=decode(value,'hex'))
    WHEN 'invitation' THEN (SELECT workspace_id FROM organisation_invitations WHERE id=value::uuid
      AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>now())
    WHEN 'event' THEN (SELECT workspace_id FROM event_types WHERE id=value::uuid)
    WHEN 'booking' THEN (SELECT workspace_id FROM bookings WHERE uid=value)
    WHEN 'image' THEN (SELECT workspace_id FROM images WHERE id=value::uuid)
  END
$$;
