import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAuthenticatedUser } from '../_shared/supabase.ts';
import { encryptSecret, maskSecret } from '../_shared/video-crypto.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const { user, adminClient } = await getAuthenticatedUser(req);
    const { data: profile } = await adminClient.from('profiles').select('role').eq('id', user.id).single();
    if (profile?.role !== 'ROLE_SUPER_ADMIN') throw new Error('Super Admin access required.');

    if (req.method === 'GET') {
      const { data: existing } = await adminClient.from('video_api_settings').select('*').limit(1).maybeSingle();
      return jsonResponse({
        settings: existing
          ? {
              ...existing,
              api_key_encrypted: undefined,
              bearer_token_encrypted: undefined,
              api_key_status: maskSecret(existing.api_key_encrypted),
              bearer_token_status: maskSecret(existing.bearer_token_encrypted)
            }
          : null
      });
    }

    const body = await req.json();
    const { data: existing } = await adminClient.from('video_api_settings').select('id').limit(1).maybeSingle();

    const updatePayload: Record<string, unknown> = {
      provider_name: body.provider_name ?? 'custom',
      api_url: body.api_url ?? null,
      custom_headers: body.custom_headers ?? {},
      timeout_ms: Number(body.timeout_ms) || 60000,
      retry_attempts: Number(body.retry_attempts) || 2,
      polling_interval_seconds: Math.max(3, Number(body.polling_interval_seconds) || 6),
      webhook_url: body.webhook_url ?? null,
      default_model: body.default_model ?? null,
      default_resolution: body.default_resolution ?? '1080p',
      max_duration_seconds: Math.min(300, Number(body.max_duration_seconds) || 300),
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

    let saved;
    if (existing?.id) {
      const { data, error } = await adminClient.from('video_api_settings').update(updatePayload).eq('id', existing.id).select('*').single();
      if (error) throw error;
      saved = data;
    } else {
      const { data, error } = await adminClient.from('video_api_settings').insert(updatePayload).select('*').single();
      if (error) throw error;
      saved = data;
    }

    return jsonResponse({
      settings: {
        ...saved,
        api_key_encrypted: undefined,
        bearer_token_encrypted: undefined,
        api_key_status: maskSecret(saved.api_key_encrypted),
        bearer_token_status: maskSecret(saved.bearer_token_encrypted)
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected error.';
    return jsonResponse({ error: message }, 400);
  }
});
