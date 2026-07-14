import { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { jsonResponse } from './cors.ts';

export const FREE_VIDEO_USED_MESSAGE = "You've used your free AI video generation. Upgrade your plan to continue creating premium videos.";
export const COOLDOWN_ACTIVE_MESSAGE = 'Generation limit reached. Please wait until your cooldown expires.';

type PlanName = 'starter_monthly' | 'professional_quarterly' | 'business_semi_annual' | 'enterprise_annual';

const DEFAULT_QUOTA: Record<PlanName, number> = {
  starter_monthly: 10,
  professional_quarterly: 30,
  business_semi_annual: 80,
  enterprise_annual: 250
};

// Runs entirely before the external (paid) video API is ever called, so
// money is never spent on a request that was always going to be rejected.
// This is the Edge Function half of the two-layer pattern; the
// trg_video_generation_limits Postgres trigger is the second, unbypassable
// layer that still applies even if this pre-check is somehow skipped.
export async function enforceVideoEligibility(adminClient: SupabaseClient, userId: string) {
  const [{ data: profile, error: profileError }, { data: subscription, error: subscriptionError }] = await Promise.all([
    adminClient.from('profiles').select('video_free_generation_used').eq('id', userId).single(),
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
    if (profile?.video_free_generation_used) {
      return jsonResponse({ error: FREE_VIDEO_USED_MESSAGE }, 402);
    }
    return null;
  }

  // Subscribed user: active-cooldown check.
  const { data: cooldown, error: cooldownError } = await adminClient
    .from('video_cooldowns')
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
  const { data: quotaSetting } = await adminClient.from('settings').select('value').eq('key', 'video_generation_quota').maybeSingle();
  const quotaMap = { ...DEFAULT_QUOTA, ...(quotaSetting?.value || {}) } as Record<PlanName, number>;
  const planName = subscription!.plan_name as PlanName;
  const quota = quotaMap[planName] ?? DEFAULT_QUOTA.starter_monthly;

  const cycleStart = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { count, error: countError } = await adminClient
    .from('video_generations')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .gte('created_at', cycleStart)
    .not('status', 'in', '("failed","cancelled")');
  if (countError) throw countError;

  if ((count || 0) >= quota) {
    await adminClient.rpc('start_video_cooldown', { target_user: userId, cooldown_reason: 'quota_exceeded' });
    return jsonResponse({ error: COOLDOWN_ACTIVE_MESSAGE }, 403);
  }

  return null;
}
