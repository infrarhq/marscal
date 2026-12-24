-- Workspaces with work due, the one waiting longest first. Looking at the oldest jobs instead
-- let one workspace with a long queue hide the others.
CREATE OR REPLACE FUNCTION marscal_shared.due(limit_count integer) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT workspace_id FROM jobs WHERE done_at IS NULL AND failed_at IS NULL
    AND run_at<=now() AND (locked_until IS NULL OR locked_until<now())
  GROUP BY workspace_id ORDER BY min(run_at) LIMIT limit_count
$$;
