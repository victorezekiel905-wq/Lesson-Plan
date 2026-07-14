import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAuthenticatedUser } from '../_shared/supabase.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const { user, adminClient } = await getAuthenticatedUser(req);
    const { data: profile } = await adminClient.from('profiles').select('role').eq('id', user.id).single();
    if (profile?.role !== 'ROLE_SUPER_ADMIN') throw new Error('Super Admin access required.');

    const { action, targetUserId, planId } = await req.json();
    if (!targetUserId) throw new Error('targetUserId is required.');

    if (action === 'suspend') {
      await adminClient.from('profiles').update({ account_status: 'suspended' }).eq('id', targetUserId);
      await adminClient.auth.admin.updateUserById(targetUserId, { ban_duration: '876000h' });
    } else if (action === 'reactivate') {
      await adminClient.from('profiles').update({ account_status: 'active' }).eq('id', targetUserId);
      await adminClient.auth.admin.updateUserById(targetUserId, { ban_duration: 'none' });
    } else if (action === 'grant_premium') {
      await adminClient.rpc('activate_subscription', {
        target_user: targetUserId,
        target_plan: planId || 'enterprise_annual',
        payment_reference: `admin_${crypto.randomUUID()}`,
        paid_amount: 0,
        paid_currency: 'NGN',
        provider_data: { source: 'admin-manage-user' }
      });
    } else if (action === 'reset_usage') {
      await adminClient.rpc('reset_usage_balances', { target_user: targetUserId });
    } else if (action === 'pause_subscription') {
      await adminClient.from('subscriptions').update({ status: 'suspended' }).eq('user_id', targetUserId).eq('status', 'active');
    } else if (action === 'resume_subscription') {
      await adminClient.from('subscriptions').update({ status: 'active' }).eq('user_id', targetUserId).eq('status', 'suspended');
    } else if (action === 'delete') {
      await adminClient.auth.admin.deleteUser(targetUserId);
    } else if (action === 'reset_video_free') {
      await adminClient.rpc('reset_video_free_generation', { target_user: targetUserId });
    } else if (action === 'reset_video_cooldown') {
      await adminClient.rpc('reset_video_cooldown', { target_user: targetUserId });
    } else if (action === 'reset_audio_free') {
      await adminClient.rpc('reset_audio_free_generation', { target_user: targetUserId });
    } else if (action === 'reset_audio_cooldown') {
      await adminClient.rpc('reset_audio_cooldown', { target_user: targetUserId });
    } else {
      throw new Error('Unsupported admin action.');
    }

    return jsonResponse({ success: true });
  } catch (error) {
    return jsonResponse({ error: error.message }, 400);
  }
});
