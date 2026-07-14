// Data-driven provider adapter layer for text-to-speech. Everything
// provider-specific (auth style, request/response shape) lives here, so a
// fourth provider can be added later with no changes to
// submit-audio-generation/check-audio-status or the frontend contract —
// just a new adapter branch plus an audio_api_settings + audio_voices row.

export interface AudioApiSettingsRow {
  id: string;
  provider_name: string;
  api_url: string | null;
  api_key_encrypted: string | null;
  bearer_token_encrypted: string | null;
  credentials_encrypted: string | null;
  custom_headers: Record<string, string> | null;
  timeout_ms: number;
  retry_attempts: number;
  is_active: boolean;
}

export interface TtsRequestParams {
  text: string;
  voiceId: string;
  gender: string;
  accent: string;
  speakingRate: number;
  pitch?: number | null;
  outputFormat: string; // 'mp3' | 'wav'
}

export interface TtsResult {
  audioBytes: Uint8Array;
  contentType: string;
}

async function synthesizeAmazonPolly(
  settings: AudioApiSettingsRow,
  apiKey: string,
  bearerToken: string,
  params: TtsRequestParams
): Promise<TtsResult> {
  // Polly's own SDK uses SigV4, which is out of scope for a lightweight
  // Edge Function adapter; this project's admin-configured `api_url` is
  // expected to point at a thin authenticated proxy/gateway in front of
  // Polly's SynthesizeSpeech action (the same "admin sets api_url +
  // credentials" pattern already used for the video provider).
  if (!settings.api_url) throw new Error('Amazon Polly is not configured (missing API URL).');
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(settings.custom_headers || {}) };
  if (apiKey) headers['x-api-key'] = apiKey;
  if (bearerToken) headers['Authorization'] = `Bearer ${bearerToken}`;

  const response = await fetch(settings.api_url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      Text: params.text,
      VoiceId: params.voiceId,
      OutputFormat: params.outputFormat === 'wav' ? 'pcm' : 'mp3',
      Engine: 'neural',
      SampleRate: '24000',
      SpeechMarkTypes: [],
      TextType: 'text',
      SpeakingRate: params.speakingRate
    })
  });
  if (!response.ok) throw new Error(`Amazon Polly request failed with status ${response.status}.`);
  const audioBytes = new Uint8Array(await response.arrayBuffer());
  return { audioBytes, contentType: params.outputFormat === 'wav' ? 'audio/wav' : 'audio/mpeg' };
}

async function synthesizeElevenLabs(
  settings: AudioApiSettingsRow,
  apiKey: string,
  params: TtsRequestParams
): Promise<TtsResult> {
  const baseUrl = settings.api_url || 'https://api.elevenlabs.io/v1/text-to-speech';
  if (!apiKey) throw new Error('ElevenLabs is not configured (missing API key).');
  const response = await fetch(`${baseUrl.replace(/\/$/, '')}/${encodeURIComponent(params.voiceId)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'xi-api-key': apiKey,
      ...(settings.custom_headers || {})
    },
    body: JSON.stringify({
      text: params.text,
      model_id: 'eleven_multilingual_v2',
      voice_settings: {
        stability: 0.5,
        similarity_boost: 0.75,
        speed: params.speakingRate
      }
    })
  });
  if (!response.ok) throw new Error(`ElevenLabs request failed with status ${response.status}.`);
  const audioBytes = new Uint8Array(await response.arrayBuffer());
  return { audioBytes, contentType: 'audio/mpeg' };
}

async function synthesizeGoogleTts(
  settings: AudioApiSettingsRow,
  bearerToken: string,
  params: TtsRequestParams
): Promise<TtsResult> {
  const baseUrl = settings.api_url || 'https://texttospeech.googleapis.com/v1/text:synthesize';
  if (!bearerToken) throw new Error('Google Cloud TTS is not configured (missing credentials/token).');
  const languageCode = params.voiceId.split('-').slice(0, 2).join('-') || 'en-US';
  const response = await fetch(baseUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${bearerToken}`,
      ...(settings.custom_headers || {})
    },
    body: JSON.stringify({
      input: { text: params.text },
      voice: { languageCode, name: params.voiceId },
      audioConfig: {
        audioEncoding: params.outputFormat === 'wav' ? 'LINEAR16' : 'MP3',
        speakingRate: params.speakingRate,
        pitch: params.pitch || 0
      }
    })
  });
  if (!response.ok) throw new Error(`Google Cloud TTS request failed with status ${response.status}.`);
  const payload = await response.json();
  if (!payload.audioContent) throw new Error('Google Cloud TTS did not return audio content.');
  const binary = atob(payload.audioContent);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { audioBytes: bytes, contentType: params.outputFormat === 'wav' ? 'audio/wav' : 'audio/mpeg' };
}

export async function synthesizeSpeech(
  provider: string,
  settings: AudioApiSettingsRow,
  apiKey: string,
  bearerToken: string,
  params: TtsRequestParams
): Promise<TtsResult> {
  if (provider === 'elevenlabs') return synthesizeElevenLabs(settings, apiKey, params);
  if (provider === 'google_tts') return synthesizeGoogleTts(settings, bearerToken, params);
  return synthesizeAmazonPolly(settings, apiKey, bearerToken, params);
}
