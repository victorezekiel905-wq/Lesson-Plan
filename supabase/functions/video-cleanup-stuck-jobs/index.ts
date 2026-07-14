import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAdminClient } from '../_shared/supabase.ts';

const cronSecret = Deno.env.get('CRON_SECRET');
const STUCK_AFTER_MS = 60 * 60 * 1000; // 1 hour with no status change is considered abandoned.

// Optional / nice-to-have: cooldown expiry and free-generation eligibility
// are both checked live at generation-attempt time, so this job exists only
// to catch jobs that never received a final status from the provider.
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    if (req.headers.get('x-cron-secret') !== cronSecret) {
      return jsonResponse({ error: 'Unauthorized cron request.' }, 401);
    }
    const adminClient = getAdminClient();
    const cutoff = new Date(Date.now() - STUCK_AFTER_MS).toISOString();

    const { data: stuckJobs, error } = await adminClient
      .from('video_generations')
      .select('id, user_id')
      .in('status', ['queued', 'initializing', 'generating', 'rendering', 'encoding'])
      .lt('updated_at', cutoff);
    if (error) throw error;

    for (const job of stuckJobs || []) {
      await adminClient
        .from('video_generations')
        .update({ status: 'failed', error_message: 'Generation timed out and was marked as failed by the cleanup job.' })
        .eq('id', job.id);
      await adminClient.from('notifications').insert({
        user_id: job.user_id,
        title: 'Video generation failed',
        message: 'Your AI video generation timed out. Please try again.'
      });
    }

    return jsonResponse({ success: true, cleaned_up: stuckJobs?.length || 0 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected error.';
    return jsonResponse({ error: message }, 400);
  }
});
