import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAuthenticatedUser } from '../_shared/supabase.ts';
import { assertRateLimit } from '../_shared/rate-limit.ts';
import { decryptSecret } from '../_shared/video-crypto.ts';
import { enforceVideoEligibility } from '../_shared/video-limits.ts';

const MAX_DURATION_SECONDS = 300; // 5 minutes, enforced server-side regardless of client input.

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    // 1. Authentication.
    const { user, adminClient } = await getAuthenticatedUser(req);

    const body = await req.json();

    // Field validation (server-side, never trust the client alone).
    if (!body.prompt || typeof body.prompt !== 'string' || !body.prompt.trim()) {
      throw new Error('A video prompt is required.');
    }
    const durationSeconds = Number(body.duration_seconds);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      throw new Error('A valid duration is required.');
    }
    if (durationSeconds > MAX_DURATION_SECONDS) {
      throw new Error('Maximum video duration is 5 minutes.');
    }

    // 2. Eligibility — BEFORE calling the external video API.
    const blocked = await enforceVideoEligibility(adminClient, user.id);
    if (blocked) return blocked;

    // 3. Rate limit (same helper/pattern as lesson-plan/timetable functions).
    await assertRateLimit(adminClient, user.id, 'video', 15);

    // 4. Load provider settings and decrypt secrets in-memory only.
    const { data: apiSettings, error: settingsError } = await adminClient.from('video_api_settings').select('*').limit(1).maybeSingle();
    if (settingsError) throw settingsError;
    if (!apiSettings || !apiSettings.api_url) {
      throw new Error('Video generation is not configured yet. Please try again later.');
    }
    const apiKey = await decryptSecret(apiSettings.api_key_encrypted);
    const bearerToken = await decryptSecret(apiSettings.bearer_token_encrypted);

    const maxDuration = Math.min(apiSettings.max_duration_seconds || MAX_DURATION_SECONDS, MAX_DURATION_SECONDS);
    if (durationSeconds > maxDuration) {
      throw new Error(`Maximum video duration for this provider is ${maxDuration} seconds.`);
    }

    const providerHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(apiSettings.custom_headers || {})
    };
    if (apiKey) providerHeaders['x-api-key'] = apiKey;
    if (bearerToken) providerHeaders['Authorization'] = `Bearer ${bearerToken}`;

    const providerPayload = {
      prompt: body.prompt.trim(),
      negative_prompt: body.negative_prompt || undefined,
      style: body.video_style || undefined,
      aspect_ratio: body.aspect_ratio || '16:9',
      resolution: body.resolution || apiSettings.default_resolution || '1080p',
      duration_seconds: durationSeconds,
      frame_rate: Number(body.frame_rate) || 24,
      seed: body.seed ? Number(body.seed) : undefined,
      model: apiSettings.default_model || undefined,
      webhook_url: apiSettings.webhook_url || undefined
    };

    // 5. Submit to the external video API only after every prior check passes.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), apiSettings.timeout_ms || 60000);
    let providerResponse: Response;
    let attempt = 0;
    const maxAttempts = Math.max(1, (apiSettings.retry_attempts || 0) + 1);
    let lastError: Error | null = null;
    try {
      while (attempt < maxAttempts) {
        attempt += 1;
        try {
          providerResponse = await fetch(apiSettings.api_url, {
            method: 'POST',
            headers: providerHeaders,
            body: JSON.stringify(providerPayload),
            signal: controller.signal
          });
          if (providerResponse.ok) break;
          lastError = new Error(`Video provider responded with status ${providerResponse.status}.`);
        } catch (fetchError) {
          lastError = fetchError instanceof Error ? fetchError : new Error('Video provider request failed.');
        }
      }
    } finally {
      clearTimeout(timeout);
    }

    if (!providerResponse! || !providerResponse.ok) {
      throw lastError || new Error('Unable to reach the video generation provider.');
    }

    const providerData = await providerResponse.json().catch(() => ({}));
    const jobId = providerData.job_id || providerData.id || providerData.request_id;
    if (!jobId) throw new Error('Video provider did not return a job identifier.');

    // 6. Store the job and return immediately for the frontend to poll/subscribe.
    const { data: insertedGeneration, error: insertError } = await adminClient
      .from('video_generations')
      .insert({
        user_id: user.id,
        prompt: providerPayload.prompt,
        negative_prompt: providerPayload.negative_prompt || null,
        video_style: body.video_style || null,
        aspect_ratio: providerPayload.aspect_ratio,
        resolution: providerPayload.resolution,
        duration_seconds: durationSeconds,
        frame_rate: providerPayload.frame_rate,
        seed: providerPayload.seed || null,
        status: 'queued',
        job_id: String(jobId),
        api_provider: apiSettings.provider_name || 'custom'
      })
      .select('*')
      .single();
    if (insertError) throw insertError;

    await adminClient.from('ai_usage').insert({
      user_id: user.id,
      request_type: 'video',
      provider: null,
      tokens_used: 0,
      model_name: apiSettings.default_model || apiSettings.provider_name || 'video',
      metadata: { job_id: String(jobId), duration_seconds: durationSeconds }
    });

    await adminClient.from('notifications').insert({
      user_id: user.id,
      title: 'Video generation started',
      message: 'Your AI video is queued and generating. We will notify you when it is ready.'
    });

    return jsonResponse({ generation: insertedGeneration, polling_interval_seconds: apiSettings.polling_interval_seconds || 6 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected error.';
    const status = message.includes('free AI video generation') ? 402
      : message.includes('cooldown') ? 403
      : 400;
    return jsonResponse({ error: message }, status);
  }
});
