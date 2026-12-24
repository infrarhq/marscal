-- Cloud Team is priced per active member: every enabled member is bookable and is one seat.
-- Explicit host selection and its price previews are retired. The tables stay, inert, so
-- older rows remain inspectable; the application no longer reads or writes them.
DROP TRIGGER users_cloud_deprovision ON users;
DROP FUNCTION remove_disabled_cloud_host();
DELETE FROM cloud_quotes;
COMMENT ON TABLE cloud_hosts IS 'Inert since 0012: every active member is bookable.';
COMMENT ON TABLE cloud_quotes IS 'Inert since 0012: host selection previews are retired.';

-- Personal and expired plans still book only the retained host. Keep a selected host,
-- otherwise the earliest active administrator.
UPDATE cloud_settings
SET personal_host_id = COALESCE(
      (SELECT u.id FROM users u WHERE u.id = cloud_settings.personal_host_id AND u.disabled_at IS NULL),
      (SELECT u.id FROM cloud_hosts h JOIN users u ON u.id = h.user_id
        WHERE u.disabled_at IS NULL ORDER BY u.is_admin DESC, u.created_at, u.id LIMIT 1),
      (SELECT u.id FROM users u WHERE u.is_admin AND u.disabled_at IS NULL
        ORDER BY u.created_at, u.id LIMIT 1)),
    revision = revision + 1
WHERE id = true;
