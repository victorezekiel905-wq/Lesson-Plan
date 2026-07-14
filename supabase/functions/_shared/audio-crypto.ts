// AES-GCM encryption for the three TTS providers' API keys / bearer
// tokens / credential blobs. The symmetric key lives only as the
// AUDIO_API_ENCRYPTION_KEY Edge Function secret (never in the database,
// never sent to the browser). Ciphertext is stored as
// "<ivBase64>:<cipherBase64>" text. Mirrors video-crypto.ts exactly.

const rawKey = Deno.env.get('AUDIO_API_ENCRYPTION_KEY');

function toBase64(bytes: Uint8Array) {
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

function fromBase64(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function getCryptoKey() {
  if (!rawKey) throw new Error('AUDIO_API_ENCRYPTION_KEY is not configured.');
  // Accept either a 32-byte base64 secret or an arbitrary passphrase; either
  // way we derive a stable 256-bit AES-GCM key via SHA-256.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawKey));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(plaintext: string): Promise<string> {
  if (!plaintext) return '';
  const key = await getCryptoKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  return `${toBase64(iv)}:${toBase64(new Uint8Array(cipherBuffer))}`;
}

export async function decryptSecret(ciphertext: string | null | undefined): Promise<string> {
  if (!ciphertext) return '';
  const [ivPart, dataPart] = ciphertext.split(':');
  if (!ivPart || !dataPart) return '';
  const key = await getCryptoKey();
  const iv = fromBase64(ivPart);
  const data = fromBase64(dataPart);
  const plainBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
  return new TextDecoder().decode(plainBuffer);
}

// Never send decrypted values to the browser. This is the only
// representation an admin UI is allowed to receive.
export function maskSecret(ciphertext: string | null | undefined): string {
  if (!ciphertext) return 'Not set';
  return '•••• set';
}
