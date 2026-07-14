import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAdminClient } from '../_shared/supabase.ts';

const flwSecret = Deno.env.get('FLW_SECRET_KEY');
const webhookHash = Deno.env.get('FLW_WEBHOOK_HASH');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    if (req.headers.get('verif-hash') !== webhookHash) {
      return jsonResponse({ error: 'Invalid webhook signature.' }, 401);
    }
    const adminClient = getAdminClient();
    const payload = await req.json();
    const txRef = payload?.data?.tx_ref;
    if (!txRef) throw new Error('Webhook payload missing tx_ref.');

    const { data: payment, error } = await adminClient.from('payments').select('*').eq('reference', txRef).single();
    if (error || !payment) throw new Error('Payment record not found.');

    if (payload?.data?.status === 'successful') {
      await adminClient.from('payments').update({
        transaction_id: String(payload.data.id),
        status: 'successful',
        provider_payload: payload
      }).eq('id', payment.id);

      await adminClient.rpc('activate_subscription', {
        target_user: payment.user_id,
        target_plan: payment.plan_name,
        payment_reference: payment.reference,
        paid_amount: payload.data.amount,
        paid_currency: payload.data.currency,
        provider_data: payload
      });
    } else {
      await adminClient.from('payments').update({ status: 'failed', provider_payload: payload }).eq('id', payment.id);
    }

    return jsonResponse({ received: true });
  } catch (error) {
    return jsonResponse({ error: error.message }, 400);
  }
});
