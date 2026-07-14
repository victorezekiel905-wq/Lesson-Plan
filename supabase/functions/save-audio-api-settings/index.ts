import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAuthenticatedUser } from '../_shared/supabase.ts';
import { encryptSecret, maskSecret } from '../_shared/audio-crypto.ts';

const VALID_PROVIDERS = new Set(['amazon_polly', 'elevenlabs', 'google_tts']);

function sanitize(row: Record<string, unknown> | null) {
  if (!row) return null;
  return {
    ...row,
    api_key_encrypted: undefined,
    bearer_token_encrypted: undefined,
    credentials_encrypted: undefined,
    api_key_status: maskSecret(row.api_key_encrypted as string | null),
    bearer_token_status: maskSecret(row.bearer_token_encrypted as string | null),
    credentials_status: maskSecret(row.credentials_encrypted as string | null)
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const { user, adminClient } = await getAuthenticatedUser(req);
    const { data: profile } = await adminClient.from('profiles').select('role').eq('id', user.id).single();
    if (profile?.role !== 'ROLE_SUPER_ADMIN') throw new Error('Super Admin access required.');

    if (req.method === 'GET') {
      // Admin UI can enable one, several, or all three providers — always
      // return the full set (existing rows or placeholders) so the panel
      // can render all three side by side.
      const { data: rows } = await adminClient.from('audio_api_settings').select('*');
      const byProvider = new Map((rows || []).map((row) => [row.provider_name, row]));
      const settings = Array.from(VALID_PROVIDERS).map((providerName) => sanitize(byProvider.get(providerName) || { provider_name: providerName }));
      return jsonResponse({ settings });
    }

    const body = await req.json();
    if (!VALID_PROVIDERS.has(body.provider_name)) {
      throw new Error('provider_name must be one of amazon_polly, elevenlabs, google_tts.');
    }

    const { data: existing } = await adminClient.from('audio_api_settings').select('id').eq('provider_name', body.provider_name).maybeSingle();

    const updatePayload: Record<string, unknown> = {
      provider_name: body.provider_name,
      api_url: body.api_url ?? null,
      custom_headers: body.custom_headers ?? {},
      timeout_ms: Number(body.timeout_ms) || 30000,
      retry_attempts: Number(body.retry_attempts) || 2,
      is_active: Boolean(body.is_active),
      updated_by: user.id
    };

    // Write-only fields: only encrypt + overwrite if the admin actually
    // typed a new value. An empty field means "leave the stored secret
    // unchanged", never "clear it silently".
    if (typeof body.api_key === 'string' && body.api_key.trim()) {
      updatePayload.api_key_encrypted = await encryptSecret(body.api_key.trim());
    }
    if (typeof body.bearer_token === 'string' && body.bearer_token.trim()) {
      updatePayload.bearer_token_encrypted = await encryptSecret(body.bearer_token.trim());
    }
    if (typeof body.credentials === 'string' && body.credentials.trim()) {
      updatePayload.credentials_encrypted = await encryptSecret(body.credentials.trim());
    }

    let saved;
    if (existing?.id) {
      const { data, error } = await adminClient.from('audio_api_settings').update(updatePayload).eq('id', existing.id).select('*').single();
      if (error) throw error;
      saved = data;
    } else {
      const { data, error } = await adminClient.from('audio_api_settings').insert(updatePayload).select('*').single();
      if (error) throw error;
      saved = data;
    }

    return jsonResponse({ settings: sanitize(saved) });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected error.';
    return jsonResponse({ error: message }, 400);
  }
});
