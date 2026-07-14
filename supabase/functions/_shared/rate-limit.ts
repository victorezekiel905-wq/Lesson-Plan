import { SupabaseClient } from 'npm:@supabase/supabase-js@2';

export async function assertRateLimit(adminClient: SupabaseClient, userId: string, requestType: string, maxPerHour: number) {
  const windowStart = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count, error } = await adminClient
    .from('ai_usage')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('request_type', requestType)
    .gte('created_at', windowStart);
  if (error) throw error;
  if ((count || 0) >= maxPerHour) {
    throw new Error('Rate limit reached. Please wait before trying again.');
  }
}
