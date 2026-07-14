import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAuthenticatedUser } from '../_shared/supabase.ts';
import { assertRateLimit } from '../_shared/rate-limit.ts';
import { decryptSecret } from '../_shared/audio-crypto.ts';
import { enforceAudioEligibility } from '../_shared/audio-limits.ts';
import { synthesizeSpeech } from '../_shared/tts-providers.ts';
import { createStorageArtifact } from '../_shared/utils.ts';
import { sendTransactionalEmail, videoEmailShell } from '../_shared/email.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    // 1. Authentication.
    const { user, adminClient } = await getAuthenticatedUser(req);

    const body = await req.json();

    // Field validation (server-side, never trust the client alone — this
    // includes source_text, which must have come back from
    // extract-document-text, not be re-parsed from a raw upload here).
    if (!body.source_text || typeof body.source_text !== 'string' || !body.source_text.trim()) {
      throw new Error('Extracted document text is required.');
    }
    if (!body.voice_id || typeof body.voice_id !== 'string') {
      throw new Error('A voice selection is required.');
    }

    // 2. Eligibility — THIS MUST HAPPEN BEFORE CALLING ANY OF THE THREE
    // PAID PROVIDERS. Mirrors the exact bug previously found and fixed in
    // the lesson-plan/timetable/video generators.
    const eligibility = await enforceAudioEligibility(adminClient, user.id);
    if (eligibility instanceof Response) return eligibility;

    const text = body.source_text.trim();
    if (text.length > eligibility.maxCharacters) {
      throw new Error(`This document is too long for your plan (${eligibility.maxCharacters.toLocaleString()} character limit). Please trim the text and try again.`);
    }

    // 3. Rate limit (same helper/pattern as lesson-plan/timetable/video functions).
    await assertRateLimit(adminClient, user.id, 'audio', 15);

    // 4. Resolve the voice -> provider from the admin-managed audio_voices
    // catalogue (never trust a client-supplied provider name directly).
    const { data: voice, error: voiceError } = await adminClient
      .from('audio_voices')
      .select('*')
      .eq('voice_id', body.voice_id)
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();
    if (voiceError) throw voiceError;
    if (!voice) throw new Error('The selected voice is not available. Please choose another.');

    // 5. Load that provider's settings and decrypt secrets in-memory only.
    const { data: apiSettings, error: settingsError } = await adminClient
      .from('audio_api_settings')
      .select('*')
      .eq('provider_name', voice.provider)
      .eq('is_active', true)
      .maybeSingle();
    if (settingsError) throw settingsError;
    if (!apiSettings) {
      throw new Error('Text-to-audio is not configured yet for this voice. Please try again later.');
    }

    const apiKey = await decryptSecret(apiSettings.api_key_encrypted);
    const bearerToken = await decryptSecret(apiSettings.bearer_token_encrypted || apiSettings.credentials_encrypted);

    const speakingRate = Number(body.speaking_rate) || 1.0;
    const pitch = body.pitch !== undefined && body.pitch !== null && body.pitch !== '' ? Number(body.pitch) : null;
    const outputFormat = body.output_format === 'wav' ? 'wav' : 'mp3';

    // 6. Insert the job row FIRST (status: queued -> extracting is already
    // done client-side -> generating), so the frontend has a row to poll
    // on immediately and the Postgres trigger enforces the free/cooldown
    // rule as the second, unbypassable layer.
    const { data: insertedGeneration, error: insertError } = await adminClient
      .from('audio_generations')
      .insert({
        user_id: user.id,
        source_file_name: body.source_file_name || null,
        source_file_path: body.source_file_path || null,
        source_file_type: body.source_file_type || null,
        source_text: text,
        provider: voice.provider,
        voice_id: voice.voice_id,
        gender: voice.gender,
        accent: voice.accent,
        speaking_rate: speakingRate,
        pitch,
        output_format: outputFormat,
        status: 'queued',
        stage_label: 'Queued'
      })
      .select('*')
      .single();
    if (insertError) throw insertError;

    // Move through Extracting -> Generating for a consistent status
    // timeline even though extraction already happened client-side via
    // extract-document-text; this keeps the SAME polling contract used
    // uniformly across every generation module on this site.
    await adminClient.from('audio_generations').update({ status: 'generating', stage_label: 'Generating' }).eq('id', insertedGeneration.id);

    // 7. Submit to the resolved TTS provider only after every prior check
    // has passed — API keys/tokens never leave this Edge Function.
    let updatePayload: Record<string, unknown>;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), apiSettings.timeout_ms || 30000);
      let result;
      try {
        result = await synthesizeSpeech(voice.provider, apiSettings, apiKey, bearerToken, {
          text,
          voiceId: voice.voice_id,
          gender: voice.gender,
          accent: voice.accent,
          speakingRate,
          pitch,
          outputFormat
        });
      } finally {
        clearTimeout(timeout);
      }

      // Most providers respond synchronously with audio bytes for
      // reasonably short inputs, so this resolves the job inline rather
      // than needing an external polling loop — see check-audio-status
      // for the (currently usually redundant) status-read-back path that
      // keeps the frontend contract uniform for any future async provider.
      const storagePath = `${user.id}/audio/${insertedGeneration.id}.${outputFormat}`;
      const artifact = await createStorageArtifact(adminClient, user.id, storagePath, result.audioBytes, result.contentType, 'audio');

      updatePayload = {
        status: 'completed',
        stage_label: 'Completed',
        storage_path: artifact.storagePath,
        file_size_bytes: result.audioBytes.byteLength,
        generation_time_ms: Date.now() - new Date(insertedGeneration.created_at).getTime(),
        completed_at: new Date().toISOString()
      };
    } catch (providerError) {
      updatePayload = {
        status: 'failed',
        stage_label: 'Failed',
        error_message: providerError instanceof Error ? providerError.message : 'Audio generation failed.'
      };
    }

    const { data: updatedGeneration, error: updateError } = await adminClient
      .from('audio_generations')
      .update(updatePayload)
      .eq('id', insertedGeneration.id)
      .select('*')
      .single();
    if (updateError) throw updateError;

    await adminClient.from('ai_usage').insert({
      user_id: user.id,
      request_type: 'audio',
      provider: null,
      tokens_used: 0,
      model_name: voice.provider,
      metadata: { voice_id: voice.voice_id, character_count: text.length }
    });

    await adminClient.from('notifications').insert({
      user_id: user.id,
      title: updatedGeneration.status === 'completed' ? 'Audio generation completed' : 'Audio generation failed',
      message: updatedGeneration.status === 'completed'
        ? 'Your AI audio is ready to preview and download.'
        : (updatePayload.error_message as string) || 'Your AI audio generation failed. Please try again.'
    });

    const { data: userProfile } = await adminClient.from('profiles').select('email, full_name').eq('id', user.id).single();
    if (userProfile?.email) {
      await sendTransactionalEmail(
        userProfile.email,
        updatedGeneration.status === 'completed' ? 'Your AI audio is ready' : 'Your AI audio generation failed',
        videoEmailShell(
          updatedGeneration.status === 'completed' ? 'Your audio is ready' : 'Audio generation failed',
          updatedGeneration.status === 'completed'
            ? `<p>Hi ${userProfile.full_name || 'there'}, your AI-generated audio has finished. Sign in to your dashboard to preview and download it.</p>`
            : `<p>Hi ${userProfile.full_name || 'there'}, unfortunately your AI audio generation did not complete. You can try again from your dashboard.</p>`
        )
      ).catch(() => {});
    }

    return jsonResponse({ generation: updatedGeneration, polling_interval_seconds: 4 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected error.';
    const status = message.includes('free AI audio generation') ? 402
      : message.includes('cooldown') ? 403
      : 400;
    return jsonResponse({ error: message }, status);
  }
});
