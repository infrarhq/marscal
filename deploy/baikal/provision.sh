#!/bin/sh
# Development only: provisions a ready Baïkal (SabreDAV) server on first start,
# without the web installer. User marscal, password pw, Basic auth, one
# calendar at /dav.php/calendars/marscal/default/. The CalDAV tests use it
# because SabreDAV validates stored objects strictly, unlike Radicale.
set -eu

BAIKAL=/var/www/baikal
CONFIG="$BAIKAL/config/baikal.yaml"
DB="$BAIKAL/Specific/db/db.sqlite"
REALM=BaikalDAV
USER=marscal
PASSWORD=pw

[ -f "$CONFIG" ] && [ -f "$DB" ] && exit 0

mkdir -p "$BAIKAL/Specific/db"
rm -f "$DB"
cat > "$CONFIG" <<YAML
system:
  configured_version: '0.10.1'
  timezone: UTC
  card_enabled: false
  cal_enabled: true
  invite_from: ''
  dav_auth_type: Basic
  admin_passwordhash: $(printf '%s' "admin:$REALM:$PASSWORD" | md5sum | cut -d' ' -f1)
  failed_access_message: 'user %u authentication failure for Baikal'
  auth_realm: $REALM
  base_uri: ''
database:
  backend: sqlite
  sqlite_file: $DB
  encryption_key: development-only
  mysql_host: ''
  mysql_dbname: ''
  mysql_username: ''
  mysql_password: ''
  pgsql_host: ''
  pgsql_dbname: ''
  pgsql_username: ''
  pgsql_password: ''
YAML

DIGEST=$(printf '%s' "$USER:$REALM:$PASSWORD" | md5sum | cut -d' ' -f1)
sqlite3 "$DB" < "$BAIKAL/Core/Resources/Db/SQLite/db.sql"
sqlite3 "$DB" <<SQL
INSERT INTO users (username, digesta1) VALUES ('$USER', '$DIGEST');
INSERT INTO principals (uri, email, displayname) VALUES ('principals/$USER', '$USER@marscal.local', 'Marscal');
INSERT INTO calendars (synctoken, components) VALUES (1, 'VEVENT,VTODO');
INSERT INTO calendarinstances (calendarid, principaluri, access, displayname, uri, calendarorder, calendarcolor, timezone, transparent)
  VALUES (last_insert_rowid(), 'principals/$USER', 1, 'Default', 'default', 0, '#1183F3', 'UTC', 0);
SQL
chown -R nginx:nginx "$BAIKAL/config" "$BAIKAL/Specific"
