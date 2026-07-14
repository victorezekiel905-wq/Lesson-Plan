import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAdminClient } from '../_shared/supabase.ts';

const cronSecret = Deno.env.get('CRON_SECRET');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    if (req.headers.get('x-cron-secret') !== cronSecret) {
      return jsonResponse({ error: 'Unauthorized cron request.' }, 401);
    }
    const adminClient = getAdminClient();
    const { data: expiredCount, error } = await adminClient.rpc('expire_due_subscriptions');
    if (error) throw error;

    const soon = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    const now = new Date().toISOString();
    const { data: expiringSoon } = await adminClient
      .from('subscriptions')
      .select('user_id, expires_at, plan_name')
      .eq('status', 'active')
      .gte('expires_at', now)
      .lte('expires_at', soon);

    for (const row of expiringSoon || []) {
      await adminClient.from('notifications').insert({
        user_id: row.user_id,
        title: 'Subscription renewal reminder',
        message: `Your ${String(row.plan_name).replace(/_/g, ' ')} plan expires on ${row.expires_at}. Renew to keep unlimited generation active.`
      });
    }

    return jsonResponse({ success: true, expired_count: expiredCount || 0, reminders_sent: expiringSoon?.length || 0 });
  } catch (error) {
    return jsonResponse({ error: error.message }, 400);
  }
});
