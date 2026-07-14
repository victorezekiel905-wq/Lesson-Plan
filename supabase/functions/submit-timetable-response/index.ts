import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAdminClient } from '../_shared/supabase.ts';

const RATE_LIMIT_WINDOW_MINUTES = 30;
const MAX_SUBMISSIONS_PER_IP = 3;
const MAX_SUBMISSIONS_PER_TOKEN = 40;

function normalizeList(value: unknown) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => String(item || '').trim()).filter(Boolean))];
}

function getClientIp(req: Request) {
  const forwarded = req.headers.get('x-forwarded-for') || req.headers.get('cf-connecting-ip') || req.headers.get('x-real-ip') || 'unknown';
  return forwarded.split(',')[0].trim() || 'unknown';
}

async function hashValue(value: string) {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function validateProjectState(project: { is_link_active: boolean; expires_at: string | null }) {
  if (!project.is_link_active) throw new Error('This timetable response link is currently closed.');
  if (project.expires_at && new Date(project.expires_at).getTime() <= Date.now()) throw new Error('This timetable response link has expired.');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const adminClient = getAdminClient();
    const body = await req.json();
    const action = body?.action || 'meta';
    const token = String(body?.token || '').trim();
    if (!token) throw new Error('Missing timetable token.');

    const { data: project, error: projectError } = await adminClient
      .from('timetable_projects')
      .select('id, user_id, school_name, session_name, term, school_days, periods, share_token, is_link_active, expires_at')
      .eq('share_token', token)
      .maybeSingle();
    if (projectError) throw projectError;
    if (!project) throw new Error('This timetable response link is not available.');

    const open = Boolean(project.is_link_active) && (!project.expires_at || new Date(project.expires_at).getTime() > Date.now());

    if (action === 'meta') {
      return jsonResponse({
        open,
        project: {
          school_name: project.school_name,
          session_name: project.session_name,
          term: project.term,
          school_days: project.school_days,
          periods: project.periods,
          expires_at: project.expires_at
        }
      });
    }

    validateProjectState(project);

    const teacherName = String(body?.teacher_name || '').trim();
    const subjects = normalizeList(body?.subjects);
    const classes = normalizeList(body?.classes);
    const availability = {
      days: normalizeList(body?.availability?.days),
      periods: normalizeList(body?.availability?.periods)
    };
    const constraintsNotes = String(body?.constraints_notes || '').trim();

    if (!teacherName) throw new Error('Teacher name is required.');
    if (!subjects.length) throw new Error('At least one subject is required.');
    if (!classes.length) throw new Error('At least one class is required.');

    const ipHash = await hashValue(getClientIp(req));
    const windowStart = new Date(Date.now() - RATE_LIMIT_WINDOW_MINUTES * 60 * 1000).toISOString();

    const [{ count: ipCount, error: ipError }, { count: tokenCount, error: tokenError }] = await Promise.all([
      adminClient
        .from('timetable_link_submissions')
        .select('id', { count: 'exact', head: true })
        .eq('timetable_project_id', project.id)
        .eq('client_ip_hash', ipHash)
        .gte('submitted_at', windowStart),
      adminClient
        .from('timetable_link_submissions')
        .select('id', { count: 'exact', head: true })
        .eq('timetable_project_id', project.id)
        .gte('submitted_at', windowStart)
    ]);

    if (ipError) throw ipError;
    if (tokenError) throw tokenError;
    if ((ipCount || 0) >= MAX_SUBMISSIONS_PER_IP || (tokenCount || 0) >= MAX_SUBMISSIONS_PER_TOKEN) {
      throw new Error('Too many submissions were received recently. Please try again later.');
    }

    const { error: insertError } = await adminClient.from('timetable_link_submissions').insert({
      timetable_project_id: project.id,
      teacher_name: teacherName,
      subjects,
      classes,
      availability,
      constraints_notes: constraintsNotes,
      submission_status: 'submitted',
      client_ip_hash: ipHash
    });
    if (insertError) throw insertError;

    return jsonResponse({ accepted: true, submitted: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected error.';
    return jsonResponse({ error: message }, 400);
  }
});
