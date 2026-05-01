-- Re-create the trigger that auto-provisions a profile for every new auth user (including anonymous).
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Backfill any existing auth.users that don't yet have a profile
INSERT INTO public.profiles (user_id, handle)
SELECT u.id, 'anon_' || substr(replace(u.id::text, '-', ''), 1, 8)
FROM auth.users u
LEFT JOIN public.profiles p ON p.user_id = u.id
WHERE p.id IS NULL;