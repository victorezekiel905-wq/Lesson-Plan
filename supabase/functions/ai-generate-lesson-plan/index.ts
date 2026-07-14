import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAuthenticatedUser } from '../_shared/supabase.ts';
import { assertRateLimit } from '../_shared/rate-limit.ts';
import { createStorageArtifact } from '../_shared/utils.ts';
import { generateText } from '../_shared/providers.ts';
import { enforceFreePlanPrecheck, FREE_PLAN_ENDED_MESSAGE } from '../_shared/generation-limits.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const { user, adminClient } = await getAuthenticatedUser(req);
    const freePlanBlocked = await enforceFreePlanPrecheck(adminClient, user.id, 'lesson_plan');
    if (freePlanBlocked) return freePlanBlocked;
    await assertRateLimit(adminClient, user.id, 'lesson_plan', 20);

    const body = await req.json();
    const objectives = Array.isArray(body.custom_objectives) ? body.custom_objectives : [];
    const provider = body.provider || 'openai';

    const systemPrompt = `You generate premium lesson plans for real schools. Return strict JSON with keys: objectives, introduction, lesson_development, activities, hots_questions, assessment, evaluation, homework, reflection, conclusion, rendered_markdown. Keep tone professional, curriculum-aware and practical.`;
    const userPrompt = `Create a lesson plan using these inputs:\n${JSON.stringify(body, null, 2)}\nLearning objectives: ${JSON.stringify(objectives)}`;
    const raw = await generateText(provider, systemPrompt, userPrompt, true);
    const parsed = JSON.parse(raw.replace(/```json|```/g, '').trim());

    const { data: insertedPlan, error: insertError } = await adminClient
      .from('lesson_plans')
      .insert({
        user_id: user.id,
        subject: body.subject,
        topic: body.topic,
        class_name: body.class_name,
        week: body.week,
        term: body.term,
        academic_session: body.academic_session,
        lesson_duration: body.lesson_duration,
        curriculum: body.curriculum,
        learning_objectives: objectives,
        previous_knowledge: body.previous_knowledge,
        teaching_method: body.teaching_method,
        instructional_materials: body.instructional_materials,
        curriculum_notes: body.curriculum_notes,
        teacher_name: body.teacher_name,
        school_name: body.school_name,
        ai_provider: provider,
        generated_content_json: parsed,
        generated_content_markdown: parsed.rendered_markdown || '',
        generation_tokens: (parsed.rendered_markdown || '').length
      })
      .select('*')
      .single();
    if (insertError) throw insertError;

    const filePath = `${user.id}/lesson-plans/${insertedPlan.id}.md`;
    const artifact = await createStorageArtifact(adminClient, user.id, filePath, parsed.rendered_markdown || '', 'text/markdown');
    await adminClient.from('generated_files').insert({
      user_id: user.id,
      entity_type: 'lesson_plan',
      entity_id: insertedPlan.id,
      title: `${body.subject} - ${body.topic}`,
      file_type: 'print',
      storage_path: artifact.storagePath,
      storage_bucket: 'exports'
    });

    await adminClient.from('ai_usage').insert({
      user_id: user.id,
      request_type: 'lesson_plan',
      provider,
      tokens_used: (parsed.rendered_markdown || '').length,
      model_name: provider,
      metadata: { subject: body.subject, topic: body.topic }
    });

    return jsonResponse({ plan: insertedPlan, file: artifact });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected error.';
    const status = message === FREE_PLAN_ENDED_MESSAGE ? 402 : 400;
    return jsonResponse({ error: message }, status);
  }
});
