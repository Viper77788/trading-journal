import { createClient, SupabaseClient } from '@supabase/supabase-js';

const rawUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const rawAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

export const isSupabaseConfigured =
  Boolean(rawUrl) &&
  Boolean(rawAnonKey) &&
  rawUrl.startsWith('http') &&
  !rawUrl.includes('<PASTE');

export const supabaseHost: string = (() => {
  if (!isSupabaseConfigured) return '(not configured)';
  try {
    return new URL(rawUrl).host;
  } catch {
    return '(invalid URL)';
  }
})();

export const supabase: SupabaseClient = createClient(
  isSupabaseConfigured ? rawUrl : 'https://placeholder.supabase.co',
  isSupabaseConfigured ? rawAnonKey : 'placeholder-anon-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  }
);
