import { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { jsonResponse } from './cors.ts';

export const FREE_PLAN_ENDED_MESSAGE = 'Your free plan has ended. Upgrade to Premium to continue generating unlimited Lesson Plans and Timetables.';

type GenerationType = 'lesson_plan' | 'timetable';

export async function enforceFreePlanPrecheck(
  adminClient: SupabaseClient,
  userId: string,
  generationType: GenerationType
) {
  const [{ data: profile, error: profileError }, { data: subscription, error: subscriptionError }] = await Promise.all([
    adminClient
      .from('profiles')
      .select('free_lesson_plan_balance, free_timetable_balance')
      .eq('id', userId)
      .single(),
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

  const planName = subscription?.plan_name || 'free';
  const remainingBalance = generationType === 'lesson_plan'
    ? profile.free_lesson_plan_balance
    : profile.free_timetable_balance;

  if (planName === 'free' && remainingBalance <= 0) {
    return jsonResponse({ error: FREE_PLAN_ENDED_MESSAGE }, 402);
  }

  return null;
}
