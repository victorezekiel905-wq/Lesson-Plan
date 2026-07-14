import { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { jsonResponse } from './cors.ts';

export const FREE_AUDIO_USED_MESSAGE = "You've used your free AI audio generation. Upgrade your plan to continue creating premium audio.";
export const COOLDOWN_ACTIVE_MESSAGE = 'Generation limit reached. Please wait until your cooldown expires.';

type PlanName = 'starter_monthly' | 'professional_quarterly' | 'business_semi_annual' | 'enterprise_annual';

const DEFAULT_QUOTA: Record<PlanName, number> = {
  starter_monthly: 20,
  professional_quarterly: 60,
  business_semi_annual: 150,
  enterprise_annual: 400
};

const DEFAULT_MAX_CHARS: Record<PlanName, number> = {
  starter_monthly: 20000,
  professional_quarterly: 40000,
  business_semi_annual: 80000,
  enterprise_annual: 150000
};

// Runs entirely before any of the three paid TTS providers is ever called,
// so money is never spent on a request that was always going to be
// rejected. This is the Edge Function half of the two-layer pattern; the
// trg_audio_generation_limits Postgres trigger is the second,
// unbypassable layer that still applies even if this pre-check is
// somehow skipped.
//
// Any user with an active row in the EXISTING `subscriptions` table
// (any of the four plans) unlocks audio the same way they already unlock
// lesson plans/timetables/video — there is no separate audio
// subscription. Only users with NO active subscription are subject to
// the one-free-generation gate.
export async function enforceAudioEligibility(adminClient: SupabaseClient, userId: string) {
  const [{ data: profile, error: profileError }, { data: subscription, error: subscriptionError }] = await Promise.all([
    adminClient.from('profiles').select('audio_free_generation_used').eq('id', userId).single(),
    adminClient
      .from('subscriptions')
      .select('plan_name, status, expires_at')
      .eq('user_id', userId)
      .in('status', ['active', 'trial'])
      .order('expires_at', { ascending: false })
      .limit(1)
      .maybeSingle()
  ]);

  if (profileError) throw profileError;
  if (subscriptionError) throw subscriptionError;

  const hasActivePremium = Boolean(subscription && subscription.plan_name !== 'free');

  if (!hasActivePremium) {
    if (profile?.audio_free_generation_used) {
      return jsonResponse({ error: FREE_AUDIO_USED_MESSAGE }, 402);
    }
    return { blocked: null, maxCharacters: DEFAULT_MAX_CHARS.starter_monthly };
  }

  // Subscribed user: active-cooldown check.
  const { data: cooldown, error: cooldownError } = await adminClient
    .from('audio_cooldowns')
    .select('cooldown_end')
    .eq('user_id', userId)
    .order('cooldown_end', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (cooldownError) throw cooldownError;

  if (cooldown && new Date(cooldown.cooldown_end).getTime() > Date.now()) {
    return jsonResponse({ error: COOLDOWN_ACTIVE_MESSAGE, cooldown_end: cooldown.cooldown_end }, 403);
  }

  // Quota check for the current 30-day cycle.
  const [{ data: quotaSetting }, { data: maxCharsSetting }] = await Promise.all([
    adminClient.from('settings').select('value').eq('key', 'audio_generation_quota').maybeSingle(),
    adminClient.from('settings').select('value').eq('key', 'audio_max_characters').maybeSingle()
  ]);
  const quotaMap = { ...DEFAULT_QUOTA, ...(quotaSetting?.value || {}) } as Record<PlanName, number>;
  const maxCharsMap = { ...DEFAULT_MAX_CHARS, ...(maxCharsSetting?.value || {}) } as Record<PlanName, number>;
  const planName = subscription!.plan_name as PlanName;
  const quota = quotaMap[planName] ?? DEFAULT_QUOTA.starter_monthly;
  const maxCharacters = maxCharsMap[planName] ?? DEFAULT_MAX_CHARS.starter_monthly;

  const cycleStart = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { count, error: countError } = await adminClient
    .from('audio_generations')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .gte('created_at', cycleStart)
    .not('status', 'in', '("failed","cancelled")');
  if (countError) throw countError;

  if ((count || 0) >= quota) {
    await adminClient.rpc('start_audio_cooldown', { target_user: userId, cooldown_reason: 'quota_exceeded' });
    return jsonResponse({ error: COOLDOWN_ACTIVE_MESSAGE }, 403);
  }

  return { blocked: null, maxCharacters };
}
