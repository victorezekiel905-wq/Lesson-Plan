import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAuthenticatedUser } from '../_shared/supabase.ts';
import { assertRateLimit } from '../_shared/rate-limit.ts';
import { createStorageArtifact, parseJsonSafe } from '../_shared/utils.ts';
import { generateText } from '../_shared/providers.ts';
import { enforceFreePlanPrecheck, FREE_PLAN_ENDED_MESSAGE } from '../_shared/generation-limits.ts';

function buildFallbackTimetable(days: string[], periods: string[], classes: string[], teachers: string[], subjects: string[]) {
  const master: Record<string, { subject: string; teacher: string; className: string }> = {};
  let classIndex = 0;
  let subjectIndex = 0;
  let teacherIndex = 0;
  for (const period of periods) {
    const usedTeachers = new Set<string>();
    for (const day of days) {
      const className = classes[classIndex % classes.length] || 'General';
      let teacher = teachers[teacherIndex % teachers.length] || 'TBD';
      let guard = 0;
      while (usedTeachers.has(teacher) && guard < teachers.length + 2) {
        teacherIndex += 1;
        teacher = teachers[teacherIndex % teachers.length] || 'TBD';
        guard += 1;
      }
      usedTeachers.add(teacher);
      master[`${day}__${period}`] = {
        subject: subjects[subjectIndex % subjects.length] || 'Study Hall',
        teacher,
        className
      };
      classIndex += 1;
      subjectIndex += 1;
      teacherIndex += 1;
    }
  }
  return { master };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const { user, adminClient } = await getAuthenticatedUser(req);
    const freePlanBlocked = await enforceFreePlanPrecheck(adminClient, user.id, 'timetable');
    if (freePlanBlocked) return freePlanBlocked;
    await assertRateLimit(adminClient, user.id, 'timetable', 10);
    const body = await req.json();
    const provider = body.provider || 'openai';

    const systemPrompt = `You generate JSON-only school timetables. Return keys master, student_views, teacher_views, validation_notes. master must be an object keyed by DAY__PERIOD with {subject,teacher,className}. Avoid teacher clashes, class clashes and uneven workload.`;
    const userPrompt = `Generate a timetable with these inputs:\n${JSON.stringify(body, null, 2)}`;

    let generated;
    try {
      const raw = await generateText(provider, systemPrompt, userPrompt, true);
      generated = parseJsonSafe(raw);
    } catch {
      generated = buildFallbackTimetable(body.schoolDays, body.periods, body.classes, body.teachers, body.subjects);
    }

    if (!generated.master) {
      generated = buildFallbackTimetable(body.schoolDays, body.periods, body.classes, body.teachers, body.subjects);
    }

    const { data: project, error } = await adminClient
      .from('timetable_projects')
      .insert({
        user_id: user.id,
        school_name: body.school_name,
        session_name: body.session_name,
        term: body.term,
        classes: body.classes,
        teachers: body.teachers,
        subjects: body.subjects,
        school_days: body.schoolDays,
        periods: body.periods,
        break_time: body.break_time,
        assembly_time: body.assembly_time,
        closing_time: body.closing_time,
        ai_provider: provider,
        generated_timetable_json: generated
      })
      .select('*')
      .single();
    if (error) throw error;

    const filePath = `${user.id}/timetables/${project.id}.json`;
    const artifact = await createStorageArtifact(adminClient, user.id, filePath, JSON.stringify(generated, null, 2), 'application/json');
    await adminClient.from('generated_files').insert({
      user_id: user.id,
      entity_type: 'timetable',
      entity_id: project.id,
      title: `${body.school_name} - ${body.term} timetable`,
      file_type: 'csv',
      storage_path: artifact.storagePath,
      storage_bucket: 'exports'
    });

    await adminClient.from('ai_usage').insert({
      user_id: user.id,
      request_type: 'timetable',
      provider,
      tokens_used: JSON.stringify(generated).length,
      model_name: provider,
      metadata: { school_name: body.school_name, term: body.term }
    });

    return jsonResponse({ project, file: artifact });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected error.';
    const status = message === FREE_PLAN_ENDED_MESSAGE ? 402 : 400;
    return jsonResponse({ error: message }, status);
  }
});
