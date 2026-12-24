-- Removal is separate from temporary disabling. Keep identities and booking
-- references so history remains intact and SSO cannot recreate membership.
ALTER TABLE users ADD COLUMN removed_at timestamptz;
ALTER TABLE users ADD CONSTRAINT removed_users_are_disabled CHECK (removed_at IS NULL OR disabled_at IS NOT NULL);

-- Concurrent team/SCIM writes cannot put a removed identity back into a group.
CREATE FUNCTION require_current_member() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE removed timestamptz;
BEGIN
  SELECT removed_at INTO removed FROM users WHERE id = NEW.user_id FOR SHARE;
  IF removed IS NOT NULL THEN
    RAISE EXCEPTION 'User has been removed from this organisation' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER team_members_current_user BEFORE INSERT OR UPDATE ON team_members
  FOR EACH ROW EXECUTE FUNCTION require_current_member();
CREATE TRIGGER scim_members_current_user BEFORE INSERT OR UPDATE ON scim_group_members
  FOR EACH ROW EXECUTE FUNCTION require_current_member();
CREATE TRIGGER sessions_current_user BEFORE INSERT ON sessions
  FOR EACH ROW EXECUTE FUNCTION require_current_member();
CREATE TRIGGER api_keys_current_user BEFORE INSERT ON api_keys
  FOR EACH ROW EXECUTE FUNCTION require_current_member();
CREATE TRIGGER passkeys_current_user BEFORE INSERT ON passkeys
  FOR EACH ROW EXECUTE FUNCTION require_current_member();
CREATE TRIGGER totp_current_user BEFORE INSERT ON user_totp
  FOR EACH ROW EXECUTE FUNCTION require_current_member();
CREATE TRIGGER recovery_current_user BEFORE INSERT ON recovery_codes
  FOR EACH ROW EXECUTE FUNCTION require_current_member();
