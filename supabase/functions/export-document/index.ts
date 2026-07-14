import { corsHeaders, jsonResponse } from '../_shared/cors.ts';
import { getAuthenticatedUser } from '../_shared/supabase.ts';
import { createStorageArtifact } from '../_shared/utils.ts';
import { PDFDocument, StandardFonts, rgb } from 'npm:pdf-lib';
import { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType } from 'npm:docx';
import XLSX from 'npm:xlsx';
import PizZip from 'npm:pizzip';
import Docxtemplater from 'npm:docxtemplater';

function flattenLessonPlan(plan: any) {
  return {
    subject: plan.subject,
    topic: plan.topic,
    class_name: plan.class_name,
    week: plan.week,
    term: plan.term,
    academic_session: plan.academic_session,
    lesson_duration: plan.lesson_duration,
    curriculum: plan.curriculum,
    teacher_name: plan.teacher_name,
    school_name: plan.school_name,
    objectives: Array.isArray(plan.learning_objectives) ? plan.learning_objectives.join('; ') : '',
    introduction: plan.generated_content_json?.introduction || '',
    lesson_development: plan.generated_content_json?.lesson_development || '',
    activities: Array.isArray(plan.generated_content_json?.activities) ? plan.generated_content_json.activities.join('; ') : String(plan.generated_content_json?.activities || ''),
    hots_questions: Array.isArray(plan.generated_content_json?.hots_questions) ? plan.generated_content_json.hots_questions.join('; ') : String(plan.generated_content_json?.hots_questions || ''),
    assessment: plan.generated_content_json?.assessment || '',
    evaluation: plan.generated_content_json?.evaluation || '',
    homework: plan.generated_content_json?.homework || '',
    reflection: plan.generated_content_json?.reflection || '',
    conclusion: plan.generated_content_json?.conclusion || '',
    rendered_markdown: plan.generated_content_markdown || ''
  };
}

async function buildLessonPlanDocx(plan: any, templateBytes?: Uint8Array) {
  const flattened = flattenLessonPlan(plan);
  if (templateBytes) {
    const zip = new PizZip(templateBytes);
    const doc = new Docxtemplater(zip, { paragraphLoop: true, linebreaks: true });
    doc.render(flattened);
    return doc.getZip().generate({ type: 'uint8array' });
  }

  const sections = [
    new Paragraph({ text: `${plan.subject} — ${plan.topic}`, heading: HeadingLevel.TITLE }),
    new Paragraph({ text: `${plan.school_name} • ${plan.class_name} • ${plan.curriculum}` }),
    new Paragraph({ text: `Week ${plan.week} • ${plan.term} • ${plan.academic_session}` }),
    new Paragraph({ text: `Teacher: ${plan.teacher_name} • Duration: ${plan.lesson_duration}` }),
    new Paragraph({ text: 'Learning Objectives', heading: HeadingLevel.HEADING_1 }),
    ...((plan.learning_objectives || []).map((objective: string) => new Paragraph({ text: objective, bullet: { level: 0 } }))),
    ...['introduction','lesson_development','activities','hots_questions','assessment','evaluation','homework','reflection','conclusion'].flatMap((key) => [
      new Paragraph({ text: key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), heading: HeadingLevel.HEADING_2 }),
      new Paragraph(String(plan.generated_content_json?.[key] || ''))
    ])
  ];
  const document = new Document({ sections: [{ children: sections }] });
  return Packer.toBuffer(document);
}

async function buildLessonPlanPdf(plan: any, templateBytes?: Uint8Array, mapping?: Record<string, any>) {
  const pdfDoc = templateBytes ? await PDFDocument.load(templateBytes) : await PDFDocument.create();
  const page = templateBytes ? pdfDoc.getPages()[0] : pdfDoc.addPage([595, 842]);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const drawText = (text: string, x: number, y: number, size = 11) => page.drawText(text, { x, y, size, font, color: rgb(0.1, 0.1, 0.1), maxWidth: 460, lineHeight: size + 2 });

  if (templateBytes && mapping) {
    const form = pdfDoc.getForm();
    const flattened = flattenLessonPlan(plan);
    for (const [key, value] of Object.entries(mapping)) {
      if (typeof value === 'string') {
        try { form.getTextField(value).setText(String(flattened[key as keyof typeof flattened] || '')); } catch {}
      } else if (value?.x !== undefined) {
        drawText(String(flattened[key as keyof typeof flattened] || ''), value.x, value.y, value.size || 10);
      }
    }
    try { form.flatten(); } catch {}
  } else {
    drawText(`${plan.subject} — ${plan.topic}`, 40, 800, 18);
    drawText(`${plan.school_name} • ${plan.class_name} • ${plan.curriculum}`, 40, 780, 11);
    let y = 750;
    const blocks = [
      ['Learning Objectives', (plan.learning_objectives || []).join(' • ')],
      ['Introduction', plan.generated_content_json?.introduction],
      ['Lesson Development', plan.generated_content_json?.lesson_development],
      ['Activities', Array.isArray(plan.generated_content_json?.activities) ? plan.generated_content_json.activities.join(' • ') : plan.generated_content_json?.activities],
      ['HOTS Questions', Array.isArray(plan.generated_content_json?.hots_questions) ? plan.generated_content_json.hots_questions.join(' • ') : plan.generated_content_json?.hots_questions],
      ['Assessment', plan.generated_content_json?.assessment],
      ['Evaluation', plan.generated_content_json?.evaluation],
      ['Homework', plan.generated_content_json?.homework],
      ['Reflection', plan.generated_content_json?.reflection],
      ['Conclusion', plan.generated_content_json?.conclusion]
    ];
    for (const [title, copy] of blocks) {
      drawText(String(title), 40, y, 12);
      y -= 18;
      drawText(String(copy || ''), 48, y, 10);
      y -= 42;
      if (y < 90) {
        y = 760;
        pdfDoc.addPage([595, 842]);
      }
    }
  }
  return pdfDoc.save();
}

function buildTimetableRows(project: any) {
  const days = project.school_days || [];
  const periods = project.periods || [];
  const master = project.generated_timetable_json?.master || {};
  const rows = [['Period', ...days]];
  for (const period of periods) {
    rows.push([
      period,
      ...days.map((day: string) => {
        const entry = master[`${day}__${period}`];
        return entry ? `${entry.subject} | ${entry.teacher} | ${entry.className || ''}` : '';
      })
    ]);
  }
  return rows;
}

async function fetchTemplate(adminClient: any, userId: string, templateId?: string) {
  if (!templateId) return null;
  const { data: template } = await adminClient.from('uploaded_templates').select('*').eq('id', templateId).eq('user_id', userId).maybeSingle();
  if (!template) return null;
  const { data, error } = await adminClient.storage.from('templates').download(template.storage_path);
  if (error || !data) return null;
  return { template, bytes: new Uint8Array(await data.arrayBuffer()) };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const { user, adminClient } = await getAuthenticatedUser(req);
    const { entityType, entityId, format } = await req.json();

    if (entityType === 'lesson_plan') {
      const { data: plan, error } = await adminClient.from('lesson_plans').select('*').eq('id', entityId).eq('user_id', user.id).single();
      if (error || !plan) throw new Error('Lesson plan not found.');
      const templateBundle = await fetchTemplate(adminClient, user.id, plan.template_id);
      let fileBytes: Uint8Array | string;
      let contentType = 'application/octet-stream';
      let extension = format;
      if (format === 'docx') {
        fileBytes = await buildLessonPlanDocx(plan, templateBundle?.template?.file_type === 'docx' ? templateBundle.bytes : undefined);
        contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      } else if (format === 'pdf') {
        fileBytes = await buildLessonPlanPdf(plan, templateBundle?.template?.file_type === 'pdf' ? templateBundle.bytes : undefined, templateBundle?.template?.mapping_json || undefined);
        contentType = 'application/pdf';
      } else {
        fileBytes = plan.generated_content_markdown || '';
        contentType = 'text/html';
        extension = 'html';
      }
      const filePath = `${user.id}/exports/lesson-plan-${plan.id}.${extension}`;
      const artifact = await createStorageArtifact(adminClient, user.id, filePath, fileBytes as any, contentType);
      await adminClient.from('generated_files').insert({
        user_id: user.id,
        entity_type: 'lesson_plan',
        entity_id: plan.id,
        title: `${plan.subject} - ${plan.topic}`,
        file_type: format,
        storage_path: artifact.storagePath,
        storage_bucket: 'exports'
      });
      return jsonResponse({ file: artifact });
    }

    const { data: project, error } = await adminClient.from('timetable_projects').select('*').eq('id', entityId).eq('user_id', user.id).single();
    if (error || !project) throw new Error('Timetable project not found.');

    const rows = buildTimetableRows(project);
    let fileBytes: Uint8Array | string;
    let contentType = 'application/octet-stream';
    let extension = format;

    if (format === 'csv') {
      fileBytes = rows.map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(',')).join('\n');
      contentType = 'text/csv';
    } else if (format === 'xlsx') {
      const worksheet = XLSX.utils.aoa_to_sheet(rows);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Master Timetable');
      fileBytes = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
      contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    } else if (format === 'docx') {
      const table = new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: rows.map((row) => new TableRow({ children: row.map((cell) => new TableCell({ children: [new Paragraph(String(cell))] })) }))
      });
      const doc = new Document({ sections: [{ children: [new Paragraph({ text: `${project.school_name} Timetable`, heading: HeadingLevel.TITLE }), table] }] });
      fileBytes = await Packer.toBuffer(doc);
      contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    } else {
      const pdfDoc = await PDFDocument.create();
      const page = pdfDoc.addPage([842, 595]);
      const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
      let y = 560;
      page.drawText(`${project.school_name} Timetable`, { x: 40, y, size: 18, font });
      y -= 30;
      for (const row of rows) {
        page.drawText(row.join('   |   ').slice(0, 130), { x: 40, y, size: 9, font });
        y -= 16;
        if (y < 40) break;
      }
      fileBytes = await pdfDoc.save();
      contentType = 'application/pdf';
    }

    const filePath = `${user.id}/exports/timetable-${project.id}.${extension}`;
    const artifact = await createStorageArtifact(adminClient, user.id, filePath, fileBytes as any, contentType);
    await adminClient.from('generated_files').insert({
      user_id: user.id,
      entity_type: 'timetable',
      entity_id: project.id,
      title: `${project.school_name} - ${project.term}`,
      file_type: format,
      storage_path: artifact.storagePath,
      storage_bucket: 'exports'
    });
    return jsonResponse({ file: artifact });
  } catch (error) {
    return jsonResponse({ error: error.message }, 400);
  }
});
