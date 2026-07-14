// Thin wrapper around the same transactional email approach already used
// for existing account emails (contact-form uses this pattern inline;
// this module lets other functions, like check-video-status, reuse it
// without duplicating the sending logic).

const resendKey = Deno.env.get('RESEND_API_KEY');
const fromEmail = Deno.env.get('FROM_EMAIL') || 'SwiftCipher <no-reply@swiftcipher.app>';

export async function sendTransactionalEmail(to: string, subject: string, html: string) {
  if (!resendKey || !to) return { sent: false };
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${resendKey}` },
    body: JSON.stringify({ from: fromEmail, to: [to], subject, html })
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.message || 'Unable to send email.');
  }
  return { sent: true };
}

export function videoEmailShell(title: string, bodyHtml: string) {
  // Reuses the same simple, brand-neutral shell as the welcome/password
  // reset templates: a heading plus body copy, no separate template file.
  return `
    <div style="font-family:Montserrat,Arial,sans-serif;max-width:520px;margin:0 auto;">
      <h2 style="color:#1E293B;">${title}</h2>
      <div style="color:#334155;font-size:15px;line-height:1.6;">${bodyHtml}</div>
      <p style="color:#94A3B8;font-size:12px;margin-top:2rem;">SwiftCipher</p>
    </div>`;
}
