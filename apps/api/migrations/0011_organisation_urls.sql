CREATE TABLE organisation_profile (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  slug text NOT NULL DEFAULT '' CHECK (slug = '' OR (length(slug) BETWEEN 2 AND 39 AND slug ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$')),
  revision integer NOT NULL DEFAULT 0
);
INSERT INTO organisation_profile (id) VALUES (true);

-- All link producers use the same namespace, including queued notification jobs.
CREATE FUNCTION public_path(path text) RETURNS text LANGUAGE sql STABLE STRICT AS $$
  SELECT CASE WHEN slug = '' THEN path ELSE '/' || slug || path END
  FROM organisation_profile WHERE id = true
$$;
