/**
 * Lightweight anonymous auth: every visitor gets a Supabase anonymous session
 * which auto-creates a pseudonymous profile via the `handle_new_user` trigger.
 * No email, no identity. The wallet address (when connected) is stored on the
 * profile but never reveals real-world identity.
 */
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type Profile = Database["public"]["Tables"]["profiles"]["Row"];

// Module-level caches so repeated callers (AppProviders, ConnectWallet,
// profile route, etc.) share a single in-flight request and never retry a
// permanent failure such as "Anonymous sign-ins are disabled".
let cachedUid: string | null = null;
let inflight: Promise<string> | null = null;
let disabledReason: Error | null = null;

export function isAnonAuthDisabled(): boolean {
  return disabledReason !== null;
}

/**
 * Clear all module-level caches. Call this from a "retry" button after the
 * user has fixed the underlying issue (e.g. enabling anonymous sign-ins in
 * the Supabase dashboard) so that subsequent ensureAnonSession() calls
 * actually hit the network again.
 */
export function resetAnonAuthCache() {
  cachedUid = null;
  inflight = null;
  disabledReason = null;
}

export async function ensureAnonSession(): Promise<string> {
  if (cachedUid) return cachedUid;
  if (disabledReason) throw disabledReason;
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      const { data: existing } = await supabase.auth.getSession();
      if (existing.session?.user.id) {
        cachedUid = existing.session.user.id;
        return cachedUid;
      }

      const { data, error } = await supabase.auth.signInAnonymously();
      if (error) {
        const msg = error.message ?? "";
        if (
          /anonymous.*(disabled|not allowed|denied)/i.test(msg) ||
          /signups? not allowed/i.test(msg)
        ) {
          disabledReason = new Error(
            "Anonymous sign-ins are disabled in your Supabase project. " +
              "Enable at: Authentication → Providers → Anonymous → toggle on.",
          );
          console.warn("[anon-auth]", disabledReason.message);
          throw disabledReason;
        }
        throw error;
      }
      if (!data.user) throw new Error("anon signin failed");
      cachedUid = data.user.id;
      return cachedUid;
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}

export async function getMyProfile(): Promise<Profile | null> {
  const { data: session } = await supabase.auth.getSession();
  let uid = session.session?.user.id;
  if (!uid) {
    try {
      uid = await ensureAnonSession();
    } catch {
      return null;
    }
  }

  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("user_id", uid)
    .maybeSingle();

  if (error) throw error;
  if (data) return data;

  // Self-heal: insert a profile if the trigger hasn't fired yet.
  const handle = "anon_" + uid.replace(/-/g, "").slice(0, 8);
  const { data: created, error: insErr } = await supabase
    .from("profiles")
    .insert({ user_id: uid, handle })
    .select()
    .single();
  if (insErr) throw insErr;
  return created;
}

export async function updateMyWallet(address: string) {
  const profile = await getMyProfile();
  if (!profile) return null;
  const { data, error } = await supabase
    .from("profiles")
    .update({ wallet_address: address })
    .eq("id", profile.id)
    .select()
    .single();
  if (error) throw error;
  return data;
}
