-- Preserve one profile per ordinary user; only the designated test identity may own several.
-- Install guards before replacing the old unique index.
CREATE TRIGGER IF NOT EXISTS profiles_owner_cardinality_insert
BEFORE INSERT ON profiles
WHEN EXISTS (SELECT 1 FROM profiles WHERE user_id=NEW.user_id)
 AND NOT EXISTS (SELECT 1 FROM users WHERE id=NEW.user_id AND lower(trim(email))='intapcard@gmail.com')
BEGIN SELECT RAISE(ABORT,'profile owner already has a profile'); END;
CREATE TRIGGER IF NOT EXISTS profiles_owner_cardinality_update
BEFORE UPDATE OF user_id ON profiles
WHEN NEW.user_id IS NOT OLD.user_id
 AND EXISTS (SELECT 1 FROM profiles WHERE user_id=NEW.user_id AND id<>OLD.id)
 AND NOT EXISTS (SELECT 1 FROM users WHERE id=NEW.user_id AND lower(trim(email))='intapcard@gmail.com')
BEGIN SELECT RAISE(ABORT,'profile owner already has a profile'); END;
CREATE TRIGGER IF NOT EXISTS users_multi_profile_email_guard
BEFORE UPDATE OF email ON users
WHEN lower(trim(coalesce(NEW.email,'')))<>'intapcard@gmail.com'
 AND (SELECT count(*) FROM profiles WHERE user_id=OLD.id)>1
BEGIN SELECT RAISE(ABORT,'multi-profile owner email cannot change'); END;
CREATE INDEX IF NOT EXISTS idx_profiles_owner_lookup ON profiles(user_id);
DROP INDEX IF EXISTS idx_profiles_user_unique;
