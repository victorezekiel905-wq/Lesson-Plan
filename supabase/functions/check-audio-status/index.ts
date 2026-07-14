import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAuthenticatedUser } from '../_shared/supabase.ts';

// Amazon Polly, ElevenLabs and Google Cloud TTS all respond synchronously
// with audio bytes for reasonably short inputs, so submit-audio-generation
// resolves the job inline and this function will usually just read back
// an already-resolved row. It still exists — and the frontend still polls
// + subscribes via Realtime through it — so the SAME pattern used
// uniformly across every generation module on this site (and a future
// genuinely-async provider) works without any frontend contract change.
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const { user, adminClient } = await getAuthenticatedUser(req);
    const { generationId } = await req.json();
    if (!generationId) throw new Error('generationId is required.');

    const { data: generation, error: genError } = await adminClient.from('audio_generations').select('*').eq('id', generationId).single();
    if (genError) throw genError;

    const { data: profile } = await adminClient.from('profiles').select('role').eq('id', user.id).single();
    if (generation.user_id !== user.id && profile?.role !== 'ROLE_SUPER_ADMIN') {
      throw new Error('You do not have access to this generation.');
    }

    return jsonResponse({ generation });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected error.';
    return jsonResponse({ error: message }, 400);
  }
});
