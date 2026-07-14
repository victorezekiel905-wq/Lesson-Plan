import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAuthenticatedUser } from '../_shared/supabase.ts';
import { planPricing } from '../_shared/utils.ts';

const flwSecret = Deno.env.get('FLW_SECRET_KEY');
const siteUrl = Deno.env.get('SITE_URL') || 'http://localhost:3000';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    if (!flwSecret) throw new Error('FLW_SECRET_KEY is not configured.');
    const { user, adminClient } = await getAuthenticatedUser(req);
    const { planId } = await req.json();
    const pricing = planPricing();
    const amount = pricing[planId as keyof typeof pricing];
    if (!amount) throw new Error('Invalid plan selected.');

    const { data: profile } = await adminClient.from('profiles').select('*').eq('id', user.id).single();
    const reference = `swiftcipher_${planId}_${crypto.randomUUID()}`;

    await adminClient.from('payments').insert({
      user_id: user.id,
      plan_name: planId,
      reference,
      amount,
      currency: 'NGN',
      status: 'pending',
      provider_payload: { initiated_at: new Date().toISOString() }
    });

    const response = await fetch('https://api.flutterwave.com/v3/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${flwSecret}` },
      body: JSON.stringify({
        tx_ref: reference,
        amount,
        currency: 'NGN',
        redirect_url: `${siteUrl}/app/payment-callback.html?reference=${encodeURIComponent(reference)}`,
        customer: { email: user.email, name: profile?.full_name || 'SwiftCipher User' },
        customizations: {
          title: 'SwiftCipher Subscription',
          description: `Payment for ${planId}`,
          logo: `${siteUrl}/assets/img/logo.svg`
        },
        meta: { user_id: user.id, plan_id: planId }
      })
    });
    const payload = await response.json();
    if (!response.ok || payload.status !== 'success') throw new Error(payload.message || 'Unable to create Flutterwave checkout link.');

    return jsonResponse({ payment_link: payload.data.link, reference });
  } catch (error) {
    return jsonResponse({ error: error.message }, 400);
  }
});
