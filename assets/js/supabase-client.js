import { toast } from './ui.js';

const config = window.SWIFTCIPHER_CONFIG || {};
export const supabase = (config.SUPABASE_URL && config.SUPABASE_ANON_KEY && window.supabase)
  ? window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    })
  : null;

export async function getSession() {
  if (!supabase) return { session: null, user: null };
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return { session: data.session, user: data.session?.user || null };
}

export async function getProfile(userId) {
  if (!supabase || !userId) return null;
  const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).single();
  if (error && error.code !== 'PGRST116') throw error;
  return data;
}

export async function getActiveSubscription(userId) {
  if (!supabase || !userId) return null;
  const { data, error } = await supabase
    .from('subscriptions')
    .select('*')
    .eq('user_id', userId)
    .in('status', ['active', 'trial'])
    .order('expires_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function invokeFunction(name, body) {
  if (!supabase) throw new Error('SwiftCipher is not configured yet.');
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) throw error;
  return data;
}

export function siteUrl(path = '') {
  const normalizedPath = String(path).replace(/^\/+/, '');
  return new URL(normalizedPath, `${config.SITE_URL || window.location.origin}/`).href;
}

export function appRoute(page = '') {
  const normalizedPage = String(page).replace(/^\/+/, '').replace(/^app\//, '');
  return siteUrl(`app/${normalizedPage}`);
}

export async function ensureAuth(redirect = appRoute('auth.html')) {
  const { user } = await getSession();
  if (!user) {
    if (location.href !== redirect) location.href = redirect;
    return null;
  }
  return user;
}

export async function signOut() {
  if (!supabase) return;
  await supabase.auth.signOut();
  toast('You have been signed out.');
  location.href = appRoute('auth.html');
}
