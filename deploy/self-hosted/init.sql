-- Run only when Postgres creates the volume. The application owns its
-- database so it can migrate and install trusted extensions, not the cluster.
\getenv app_password APP_DB_PASSWORD
CREATE ROLE marscal LOGIN PASSWORD :'app_password';
ALTER DATABASE marscal OWNER TO marscal;
