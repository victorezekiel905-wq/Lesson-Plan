import { bootTheme, bindThemeToggle, toast, modal, guardConfigured } from './ui.js';
import { supabase, ensureAuth, invokeFunction, getActiveSubscription } from './supabase-client.js';
import { lessonPlanTemplateCatalog } from './templates.js';

bootTheme();
window.addEventListener('DOMContentLoaded', async () => {
  bindThemeToggle();
  guardConfigured();
  const user = await ensureAuth();
  if (!user || !supabase) return;

  const templateWrap = document.querySelector('[data-template-catalog]');
  templateWrap.innerHTML = lessonPlanTemplateCatalog.map((template) => `
    <div class="card">
      <div class="badge">${template.curriculum}</div>
      <h3>${template.title}</h3>
      <p class="subtle">${template.description}</p>
      <p class="subtle">${template.sections.join(' • ')}</p>
    </div>
  `).join('');

  const subscription = await getActiveSubscription(user.id).catch(() => null);
  document.querySelector('[data-plan-banner]').textContent = subscription?.plan_name || 'Free Plan';

  async function loadPlans() {
    const { data, error } = await supabase.from('lesson_plans').select('*').eq('user_id', user.id).order('updated_at', { ascending: false }).limit(12);
    if (error) return toast(error.message, 'error');
    document.querySelector('[data-plan-list]').innerHTML = data.map((plan) => `
      <div class="card">
        <div style="display:flex;justify-content:space-between;gap:1rem;align-items:start;">
          <div>
            <strong>${plan.topic}</strong>
            <div class="subtle">${plan.subject} • ${plan.class_name} • ${plan.curriculum}</div>
          </div>
          <button class="btn btn-secondary" data-open-plan='${JSON.stringify(plan).replace(/'/g, '&apos;')}'>Open</button>
        </div>
      </div>
    `).join('') || `
      <div class="card empty-state">
        <img src="../assets/img/illustrations/empty-lessons.svg" alt="" width="160" height="134" style="max-width:160px;" />
        <h4>No lesson plans yet</h4>
        <p class="subtle">Create your first plan to see it here.</p>
      </div>`;

    document.querySelectorAll('[data-open-plan]').forEach((button) => {
      button.addEventListener('click', () => {
        const plan = JSON.parse(button.dataset.openPlan.replace(/&apos;/g, "'"));
        populateEditor(plan);
        modal('plan-modal', true);
      });
    });
  }

  function populateEditor(plan) {
    document.getElementById('editor-plan-id').value = plan.id;
    document.getElementById('editor-plan-title').value = `${plan.subject} — ${plan.topic}`;
    document.getElementById('editor-plan-content').value = plan.generated_content_markdown || plan.generated_content_json?.rendered_markdown || '';
  }

  document.getElementById('close-plan-modal')?.addEventListener('click', () => modal('plan-modal', false));

  document.getElementById('save-plan-editor')?.addEventListener('click', async () => {
    const id = document.getElementById('editor-plan-id').value;
    const content = document.getElementById('editor-plan-content').value;
    const { error } = await supabase.from('lesson_plans').update({ generated_content_markdown: content }).eq('id', id);
    if (error) return toast(error.message, 'error');
    toast('Lesson plan saved.');
    modal('plan-modal', false);
    loadPlans();
  });

  document.getElementById('lesson-plan-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    payload.custom_objectives = payload.custom_objectives?.split('\n').filter(Boolean) || [];
    payload.provider = window.SWIFTCIPHER_CONFIG.DEFAULT_AI_PROVIDER || 'openai';
    try {
      const result = await invokeFunction('ai-generate-lesson-plan', payload);
      toast('Lesson plan generated successfully.');
      if (result?.plan) populateEditor(result.plan);
      modal('plan-modal', true);
      loadPlans();
    } catch (error) {
      toast(error.message, 'error');
      if (error.message.includes('free plan')) {
        document.querySelector('[data-free-limit]').classList.remove('hidden');
      }
    }
  });

  document.getElementById('template-upload-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const file = document.getElementById('template-file').files[0];
    if (!file) return toast('Choose a DOCX or PDF template first.', 'error');
    if (!['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/pdf'].includes(file.type)) {
      return toast('Only DOCX and PDF templates are allowed.', 'error');
    }
    const userFolder = `${user.id}/${Date.now()}-${file.name}`;
    const { error: uploadError } = await supabase.storage.from('templates').upload(userFolder, file, { upsert: false });
    if (uploadError) return toast(uploadError.message, 'error');
    const mappingJson = document.getElementById('template-mapping').value.trim();
    const { error } = await supabase.from('uploaded_templates').insert({
      user_id: user.id,
      file_name: file.name,
      storage_path: userFolder,
      file_type: file.type === 'application/pdf' ? 'pdf' : 'docx',
      mapping_json: mappingJson ? JSON.parse(mappingJson) : null,
      is_default: false
    });
    if (error) return toast(error.message, 'error');
    toast('Template uploaded. It will be available during export generation.');
    event.currentTarget.reset();
  });

  document.getElementById('request-plan-export')?.addEventListener('click', async () => {
    const id = document.getElementById('editor-plan-id').value;
    const format = document.getElementById('plan-export-format').value;
    if (!id) return toast('Open a lesson plan before exporting.', 'error');
    try {
      const result = await invokeFunction('export-document', { entityType: 'lesson_plan', entityId: id, format });
      toast('Export created. Open the returned file from your generated files list.');
      if (result?.file?.downloadUrl) window.open(result.file.downloadUrl, '_blank');
    } catch (error) {
      toast(error.message, 'error');
    }
  });

  loadPlans();
});
