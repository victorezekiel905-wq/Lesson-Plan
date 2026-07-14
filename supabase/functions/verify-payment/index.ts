import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAuthenticatedUser } from '../_shared/supabase.ts';

const flwSecret = Deno.env.get('FLW_SECRET_KEY');
const resendKey = Deno.env.get('RESEND_API_KEY');
const fromEmail = Deno.env.get('FROM_EMAIL') || 'SwiftCipher <no-reply@swiftcipher.app>';

async function sendReceipt(email: string, planName: string, amount: number, reference: string) {
  if (!resendKey) return;
  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${resendKey}` },
    body: JSON.stringify({
      from: fromEmail,
      to: [email],
      subject: 'SwiftCipher payment receipt',
      html: `<p>Your payment was successful.</p><p>Plan: ${planName}</p><p>Amount: ₦${amount}</p><p>Reference: ${reference}</p>`
    })
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    if (!flwSecret) throw new Error('FLW_SECRET_KEY is not configured.');
    const { user, adminClient } = await getAuthenticatedUser(req);
    const { reference, transactionId } = await req.json();

    const { data: payment, error: paymentError } = await adminClient.from('payments').select('*').eq('reference', reference).eq('user_id', user.id).single();
    if (paymentError || !payment) throw new Error('Payment record not found.');

    const verifyId = transactionId || payment.transaction_id;
    const response = await fetch(`https://api.flutterwave.com/v3/transactions/${verifyId}/verify`, {
      headers: { Authorization: `Bearer ${flwSecret}` }
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.message || 'Unable to verify payment.');

    const tx = payload.data;
    if (tx.status !== 'successful' || tx.tx_ref !== reference) throw new Error('Payment has not been confirmed as successful.');

    await adminClient.from('payments').update({
      transaction_id: String(tx.id),
      status: 'successful',
      provider_payload: payload
    }).eq('id', payment.id);

    const { data: subscription, error } = await adminClient.rpc('activate_subscription', {
      target_user: user.id,
      target_plan: payment.plan_name,
      payment_reference: reference,
      paid_amount: tx.amount,
      paid_currency: tx.currency,
      provider_data: payload
    });
    if (error) throw error;

    await sendReceipt(user.email || '', payment.plan_name, Number(tx.amount || 0), reference);
    return jsonResponse({ success: true, subscription, payment: tx });
  } catch (error) {
    return jsonResponse({ error: error.message }, 400);
  }
});
