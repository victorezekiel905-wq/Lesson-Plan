import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAuthenticatedUser } from '../_shared/supabase.ts';

const SUPPORTED_TYPES = new Set(['doc', 'docx', 'pdf', 'rtf', 'txt', 'odt']);

function extensionOf(fileName: string) {
  const parts = fileName.toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

function stripXmlTags(xml: string) {
  return xml
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function extractFromDocx(bytes: Uint8Array) {
  const { default: JSZip } = await import('npm:jszip@3');
  const zip = await JSZip.loadAsync(bytes);
  const documentXml = await zip.file('word/document.xml')?.async('string');
  if (!documentXml) throw new Error('Unable to read this .docx file — it may be corrupted.');
  return stripXmlTags(documentXml);
}

async function extractFromOdt(bytes: Uint8Array) {
  const { default: JSZip } = await import('npm:jszip@3');
  const zip = await JSZip.loadAsync(bytes);
  const contentXml = await zip.file('content.xml')?.async('string');
  if (!contentXml) throw new Error('Unable to read this .odt file — it may be corrupted.');
  return stripXmlTags(contentXml);
}

async function extractFromPdf(bytes: Uint8Array) {
  const pdfParse = (await import('npm:pdf-parse@1.1.1')).default;
  const result = await pdfParse(bytes);
  return String(result.text || '').replace(/\s+/g, ' ').trim();
}

function extractFromRtf(bytes: Uint8Array) {
  const raw = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  return raw
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractFromLegacyDoc(bytes: Uint8Array) {
  // Legacy binary .doc has no simple text container. As a best-effort
  // fallback (the same technique commonly used for quick .doc text
  // recovery), pull out printable-ASCII runs of 4+ characters, which
  // typically captures the document's visible text while skipping binary
  // formatting structures.
  const raw = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const matches = raw.match(/[\x20-\x7E]{4,}/g) || [];
  const text = matches.join(' ').replace(/\s+/g, ' ').trim();
  if (!text) throw new Error('Unable to extract readable text from this legacy .doc file. Please re-save it as .docx or .pdf and try again.');
  return text;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const { user, adminClient } = await getAuthenticatedUser(req);
    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) throw new Error('A document file is required.');

    const extension = extensionOf(file.name);
    if (!SUPPORTED_TYPES.has(extension)) {
      throw new Error('Unsupported file type. Please upload a .doc, .docx, .pdf, .rtf, .txt, or .odt file.');
    }

    const { data: maxMbSetting } = await adminClient.from('settings').select('value').eq('key', 'audio_upload_max_mb').maybeSingle();
    const maxMb = Number(maxMbSetting?.value) || 20;
    if (file.size > maxMb * 1024 * 1024) {
      throw new Error(`File is too large. The maximum upload size is ${maxMb}MB.`);
    }

    const bytes = new Uint8Array(await file.arrayBuffer());

    let extractedText = '';
    if (extension === 'txt') {
      extractedText = new TextDecoder('utf-8', { fatal: false }).decode(bytes).trim();
    } else if (extension === 'docx') {
      extractedText = await extractFromDocx(bytes);
    } else if (extension === 'odt') {
      extractedText = await extractFromOdt(bytes);
    } else if (extension === 'pdf') {
      extractedText = await extractFromPdf(bytes);
    } else if (extension === 'rtf') {
      extractedText = extractFromRtf(bytes);
    } else if (extension === 'doc') {
      extractedText = extractFromLegacyDoc(bytes);
    }

    if (!extractedText) {
      throw new Error('No readable text could be extracted from this document.');
    }

    // Store the original file in Storage under a per-user, signed-URL-only
    // path so it can be referenced later without ever being public.
    const storagePath = `${user.id}/source-documents/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const { error: uploadError } = await adminClient.storage
      .from('audio-documents')
      .upload(storagePath, bytes, { contentType: file.type || 'application/octet-stream', upsert: true });
    if (uploadError) throw uploadError;

    return jsonResponse({
      source_text: extractedText,
      source_file_name: file.name,
      source_file_path: storagePath,
      source_file_type: extension,
      character_count: extractedText.length
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected error.';
    return jsonResponse({ error: message }, 400);
  }
});
