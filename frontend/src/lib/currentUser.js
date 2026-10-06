import { supabase } from './supabase';

/**
 * Fast helper to obtain the current authenticated user without triggering
 * an external network call to /auth/v1/user every time.
 *
 * @returns {Promise<import('@supabase/supabase-js').User|null>}
 */
export async function getCurrentUser() {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user) {
      return session.user;
    }
  } catch (e) {
    console.warn('[getCurrentUser] Error retrieving local session:', e);
  }
  return null;
}
