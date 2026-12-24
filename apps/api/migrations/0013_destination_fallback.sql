-- Users with connected calendars but no destination got no calendar events:
-- disconnecting the account that held the destination left it empty. Give them
-- the first writable calendar by name, the rule used when connecting.
UPDATE users u SET destination_calendar_id = (
  SELECT c.id FROM calendars c JOIN calendar_connections cc ON cc.id = c.connection_id
   WHERE cc.user_id = u.id AND NOT c.read_only
   ORDER BY c.name, cc.created_at, c.id LIMIT 1)
 WHERE u.destination_calendar_id IS NULL
   AND EXISTS (SELECT 1 FROM calendars c JOIN calendar_connections cc ON cc.id = c.connection_id
                WHERE cc.user_id = u.id AND NOT c.read_only);
