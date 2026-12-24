-- Workspaces with a connected account that is due for its check.
CREATE FUNCTION marscal_shared.calendar_checks() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT cc.workspace_id FROM calendar_connections cc JOIN users u ON u.id=cc.user_id
    WHERE u.disabled_at IS NULL AND u.removed_at IS NULL
      AND (cc.checked_at IS NULL OR cc.checked_at<now()-interval '1 hour')
$$;
REVOKE ALL ON FUNCTION marscal_shared.calendar_checks() FROM PUBLIC;
