import { SupabaseClient } from 'npm:@supabase/supabase-js@2';

export function planDurations() {
  return {
    starter_monthly: 30,
    professional_quarterly: 90,
    business_semi_annual: 180,
    enterprise_annual: 365
  } as const;
}

export function planPricing() {
  return {
    starter_monthly: 3000,
    professional_quarterly: 8000,
    business_semi_annual: 14000,
    enterprise_annual: 25000
  } as const;
}

export async function createStorageArtifact(
  adminClient: SupabaseClient,
  userId: string,
  path: string,
  content: Blob | Uint8Array | string,
  contentType: string,
  bucket = 'exports'
) {
  const uploadBody = typeof content === 'string' ? new Blob([content], { type: contentType }) : content;
  const { error } = await adminClient.storage.from(bucket).upload(path, uploadBody, { contentType, upsert: true });
  if (error) throw error;
  const { data: signed } = await adminClient.storage.from(bucket).createSignedUrl(path, 60 * 60 * 24 * 7);
  return { storagePath: path, downloadUrl: signed?.signedUrl || null };
}

export function parseJsonSafe<T>(text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    const cleaned = text.replace(/```json|```/g, '').trim();
    return JSON.parse(cleaned) as T;
  }
}
