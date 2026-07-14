import { corsHeaders, jsonResponse } from '../_shared/cors.ts';

const resendKey = Deno.env.get('RESEND_API_KEY');
const fromEmail = Deno.env.get('FROM_EMAIL') || 'SwiftCipher <no-reply@swiftcipher.app>';
const adminEmail = Deno.env.get('ADMIN_CONTACT_EMAIL') || 'ekwuemevictor39@gmail.com';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const body = await req.json();
    if (!body.name || !body.email || !body.school || !body.message) throw new Error('Please fill all contact form fields.');
    if (!resendKey) return jsonResponse({ accepted: true, note: 'RESEND_API_KEY is not set yet. Message payload was validated successfully.' });

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${resendKey}` },
      body: JSON.stringify({
        from: fromEmail,
        to: [adminEmail],
        subject: `SwiftCipher contact form from ${body.name}`,
        reply_to: body.email,
        html: `<p><strong>Name:</strong> ${body.name}</p><p><strong>Email:</strong> ${body.email}</p><p><strong>School:</strong> ${body.school}</p><p>${body.message}</p>`
      })
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.message || 'Unable to send contact email.');
    return jsonResponse({ accepted: true });
  } catch (error) {
    return jsonResponse({ error: error.message }, 400);
  }
});
