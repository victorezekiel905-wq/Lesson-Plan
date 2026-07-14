import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAuthenticatedUser } from '../_shared/supabase.ts';
import { decryptSecret } from '../_shared/video-crypto.ts';
import { createStorageArtifact } from '../_shared/utils.ts';
import { sendTransactionalEmail, videoEmailShell } from '../_shared/email.ts';

const STATUS_MAP: Record<string, string> = {
  queued: 'queued',
  pending: 'queued',
  initializing: 'initializing',
  starting: 'initializing',
  generating: 'generating',
  processing: 'generating',
  rendering: 'rendering',
  encoding: 'encoding',
  completed: 'completed',
  succeeded: 'completed',
  success: 'completed',
  failed: 'failed',
  error: 'failed',
  cancelled: 'cancelled',
  canceled: 'cancelled'
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const { user, adminClient } = await getAuthenticatedUser(req);
    const { generationId } = await req.json();
    if (!generationId) throw new Error('generationId is required.');

    const { data: generation, error: genError } = await adminClient.from('video_generations').select('*').eq('id', generationId).single();
    if (genError) throw genError;

    const { data: profile } = await adminClient.from('profiles').select('role').eq('id', user.id).single();
    if (generation.user_id !== user.id && profile?.role !== 'ROLE_SUPER_ADMIN') {
      throw new Error('You do not have access to this generation.');
    }

    // Nothing left to poll once we've reached a terminal state.
    if (['completed', 'failed', 'cancelled'].includes(generation.status)) {
      return jsonResponse({ generation });
    }

    const { data: apiSettings, error: settingsError } = await adminClient.from('video_api_settings').select('*').limit(1).maybeSingle();
    if (settingsError) throw settingsError;
    if (!apiSettings || !apiSettings.api_url) throw new Error('Video generation is not configured yet.');

    // Do not poll faster than the admin-configured interval.
    const minIntervalMs = Math.max(3, apiSettings.polling_interval_seconds || 6) * 1000;
    const lastCheckedMs = new Date(generation.updated_at).getTime();
    if (Date.now() - lastCheckedMs < minIntervalMs) {
      return jsonResponse({ generation, throttled: true });
    }

    const apiKey = await decryptSecret(apiSettings.api_key_encrypted);
    const bearerToken = await decryptSecret(apiSettings.bearer_token_encrypted);
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(apiSettings.custom_headers || {}) };
    if (apiKey) headers['x-api-key'] = apiKey;
    if (bearerToken) headers['Authorization'] = `Bearer ${bearerToken}`;

    const statusUrl = `${apiSettings.api_url.replace(/\/generate\/?$/, '')}/status/${encodeURIComponent(generation.job_id)}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), apiSettings.timeout_ms || 60000);
    let providerData: Record<string, unknown> = {};
    try {
      const response = await fetch(statusUrl, { headers, signal: controller.signal });
      providerData = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`Video provider status check failed with ${response.status}.`);
    } finally {
      clearTimeout(timeout);
    }

    const rawStatus = String(providerData.status || providerData.state || 'queued').toLowerCase();
    const mappedStatus = STATUS_MAP[rawStatus] || 'generating';

    const updatePayload: Record<string, unknown> = {
      status: mappedStatus,
      progress_percent: Number(providerData.progress ?? providerData.progress_percent ?? generation.progress_percent ?? 0),
      stage_label: providerData.stage || providerData.stage_label || mappedStatus,
      estimated_seconds_remaining: providerData.eta_seconds ?? providerData.estimated_seconds_remaining ?? null
    };

    if (mappedStatus === 'completed') {
      const previewUrl = providerData.preview_url || providerData.video_url || providerData.url || null;
      updatePayload.preview_url = previewUrl;
      updatePayload.provider_download_url = providerData.download_url || previewUrl;
      updatePayload.file_size_bytes = providerData.file_size_bytes || null;
      updatePayload.generation_time_ms = providerData.generation_time_ms || (Date.now() - new Date(generation.created_at).getTime());
      updatePayload.progress_percent = 100;
      updatePayload.completed_at = new Date().toISOString();

      // Mirror into Supabase Storage when the provider gives us bytes to
      // stream, so downloads always go through signed, time-limited URLs
      // rather than a permanent public link.
      if (previewUrl) {
        try {
          const videoResponse = await fetch(previewUrl);
          if (videoResponse.ok) {
            const videoBytes = new Uint8Array(await videoResponse.arrayBuffer());
            const storagePath = `${generation.user_id}/videos/${generation.id}.mp4`;
            const artifact = await createStorageArtifact(adminClient, generation.user_id, storagePath, videoBytes, 'video/mp4', 'videos');
            updatePayload.storage_path = artifact.storagePath;
          }
        } catch {
          // Non-fatal: the provider URL is still usable as a fallback.
        }
      }
    } else if (mappedStatus === 'failed') {
      updatePayload.error_message = providerData.error || providerData.message || 'Video generation failed.';
    }

    const { data: updatedGeneration, error: updateError } = await adminClient
      .from('video_generations')
      .update(updatePayload)
      .eq('id', generationId)
      .select('*')
      .single();
    if (updateError) throw updateError;

    if (mappedStatus === 'completed' || mappedStatus === 'failed') {
      const { data: userProfile } = await adminClient.from('profiles').select('email, full_name').eq('id', generation.user_id).single();
      await adminClient.from('notifications').insert({
        user_id: generation.user_id,
        title: mappedStatus === 'completed' ? 'Video generation completed' : 'Video generation failed',
        message: mappedStatus === 'completed'
          ? 'Your AI video is ready to preview and download.'
          : (updatePayload.error_message as string) || 'Your AI video generation failed. Please try again.'
      });
      if (userProfile?.email) {
        await sendTransactionalEmail(
          userProfile.email,
          mappedStatus === 'completed' ? 'Your AI video is ready' : 'Your AI video generation failed',
          videoEmailShell(
            mappedStatus === 'completed' ? 'Your video is ready' : 'Video generation failed',
            mappedStatus === 'completed'
              ? `<p>Hi ${userProfile.full_name || 'there'}, your AI-generated video has finished rendering. Sign in to your dashboard to preview and download it.</p>`
              : `<p>Hi ${userProfile.full_name || 'there'}, unfortunately your AI video generation did not complete. You can try again from your dashboard.</p>`
          )
        ).catch(() => {});
      }
    }

    return jsonResponse({ generation: updatedGeneration });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected error.';
    return jsonResponse({ error: message }, 400);
  }
});
