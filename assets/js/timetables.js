import { bootTheme, bindThemeToggle, toast, modal, guardConfigured, formatDate } from './ui.js';
import { supabase, ensureAuth, invokeFunction, getActiveSubscription, appRoute } from './supabase-client.js';
import { timetableDefaults } from './templates.js';

bootTheme();
window.addEventListener('DOMContentLoaded', async () => {
  bindThemeToggle();
  guardConfigured();
  const user = await ensureAuth();
  if (!user || !supabase) return;

  document.getElementById('school-days').value = timetableDefaults.schoolDays.join(', ');
  document.getElementById('periods').value = timetableDefaults.periods.join(', ');
  const subscription = await getActiveSubscription(user.id).catch(() => null);
  document.querySelector('[data-plan-banner]').textContent = subscription?.plan_name || 'Free Plan';

  const state = {
    currentProject: null,
    dragSource: null,
    submissions: [],
    channel: null
  };

  const els = {
    projectList: document.querySelector('[data-project-list]'),
    shareShell: document.querySelector('[data-share-link-shell]'),
    emptyState: document.querySelector('[data-collaboration-empty]'),
    submissionsShell: document.querySelector('[data-submissions-shell]'),
    submissionsList: document.querySelector('[data-submissions-list]'),
    submissionsCount: document.querySelector('[data-submissions-count]'),
    selectedProjectName: document.querySelector('[data-selected-project-name]'),
    selectedProjectMeta: document.querySelector('[data-selected-project-meta]'),
    linkStatusBadge: document.querySelector('[data-link-status-badge]'),
    shareLinkDisplay: document.getElementById('share-link-display'),
    generateShareLink: document.getElementById('generate-share-link'),
    copyShareLink: document.getElementById('copy-share-link'),
    toggleShareLink: document.getElementById('toggle-share-link'),
    prefillFromSubmissions: document.getElementById('prefill-from-submissions'),
    timetableForm: document.getElementById('timetable-form'),
    teacherAvailability: document.getElementById('teacher-availability'),
    constraintPreferences: document.getElementById('constraint-preferences')
  };

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>\"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const unique = (items) => [...new Set(items.filter(Boolean).map((item) => String(item).trim()).filter(Boolean))];
  const splitList = (value) => unique(String(value || '').split(/[,\n]/));
  const buildShareUrl = (token) => `${appRoute('timetable-response.html')}?t=${encodeURIComponent(token)}`;

  function generateShareToken() {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  function getLinkStatus(project) {
    if (!project) return { label: 'Waiting for selection', isOpen: false };
    const expired = project.expires_at && new Date(project.expires_at).getTime() <= Date.now();
    if (!project.share_token) return { label: 'Link not generated', isOpen: false };
    if (expired) return { label: `Expired ${formatDate(project.expires_at)}`, isOpen: false };
    if (!project.is_link_active) return { label: 'Submissions closed', isOpen: false };
    return { label: 'Submissions open', isOpen: true };
  }

  function renderGrid(master) {
    const grid = document.getElementById('timetable-grid');
    const days = state.currentProject?.school_days || timetableDefaults.schoolDays;
    const periods = state.currentProject?.periods || timetableDefaults.periods;
    grid.style.setProperty('--days', String(days.length));
    let html = `<div class="drag-pill">Periods</div>${days.map((day) => `<div class="drag-pill">${escapeHtml(day)}</div>`).join('')}`;
    periods.forEach((period) => {
      html += `<div class="drag-pill">${escapeHtml(period)}</div>`;
      days.forEach((day) => {
        const key = `${day}__${period}`;
        const entry = master[key];
        html += `
          <div class="timetable-cell" draggable="true" data-cell-key="${escapeHtml(key)}">
            ${entry ? `<strong>${escapeHtml(entry.subject)}</strong><div class="subtle">${escapeHtml(entry.teacher)}</div><div class="subtle">${escapeHtml(entry.className || '')}</div>` : '<span class="subtle">Drop or click to assign</span>'}
          </div>`;
      });
    });
    grid.innerHTML = html;

    grid.querySelectorAll('.timetable-cell').forEach((cell) => {
      cell.addEventListener('dragstart', () => { state.dragSource = cell.dataset.cellKey; });
      cell.addEventListener('dragover', (event) => { event.preventDefault(); cell.classList.add('drag-over'); });
      cell.addEventListener('dragleave', () => cell.classList.remove('drag-over'));
      cell.addEventListener('drop', async (event) => {
        event.preventDefault();
        cell.classList.remove('drag-over');
        await swapCells(state.dragSource, cell.dataset.cellKey);
      });
      cell.addEventListener('click', () => {
        const masterGrid = state.currentProject?.generated_timetable_json?.master || {};
        document.getElementById('cell-key').value = cell.dataset.cellKey;
        document.getElementById('cell-subject').value = masterGrid[cell.dataset.cellKey]?.subject || '';
        document.getElementById('cell-teacher').value = masterGrid[cell.dataset.cellKey]?.teacher || '';
        document.getElementById('cell-class').value = masterGrid[cell.dataset.cellKey]?.className || '';
        modal('cell-modal', true);
      });
    });
  }

  async function swapCells(sourceKey, targetKey) {
    if (!state.currentProject || !sourceKey || !targetKey || sourceKey === targetKey) return;
    const master = { ...(state.currentProject.generated_timetable_json?.master || {}) };
    const temp = master[sourceKey];
    master[sourceKey] = master[targetKey] || null;
    master[targetKey] = temp || null;
    await persistGrid(master);
  }

  async function persistGrid(master) {
    state.currentProject.generated_timetable_json = { ...(state.currentProject.generated_timetable_json || {}), master };
    const { data, error } = await supabase.from('timetable_projects').update({ generated_timetable_json: state.currentProject.generated_timetable_json }).eq('id', state.currentProject.id).select('*').single();
    if (error) return toast(error.message, 'error');
    state.currentProject = data;
    renderGrid(master);
    renderCollaborationPanel();
    toast('Timetable changes saved.');
  }

  async function unsubscribeRealtime() {
    if (state.channel) {
      await supabase.removeChannel(state.channel);
      state.channel = null;
    }
  }

  async function loadSubmissions() {
    if (!state.currentProject?.id) return;
    const { data, error } = await supabase
      .from('timetable_link_submissions')
      .select('*')
      .eq('timetable_project_id', state.currentProject.id)
      .order('submitted_at', { ascending: false });
    if (error) return toast(error.message, 'error');
    state.submissions = data || [];
    renderSubmissions();
  }

  function subscribeToSubmissions() {
    unsubscribeRealtime();
    if (!state.currentProject?.id) return;
    state.channel = supabase
      .channel(`timetable_link_submissions_${state.currentProject.id}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'timetable_link_submissions',
        filter: `timetable_project_id=eq.${state.currentProject.id}`
      }, async () => {
        await loadSubmissions();
        toast('Teacher responses updated in real time.');
      })
      .subscribe();
  }

  function renderSubmissions() {
    if (!state.currentProject) {
      els.submissionsShell.classList.add('hidden');
      els.emptyState.classList.remove('hidden');
      return;
    }

    els.submissionsShell.classList.remove('hidden');
    els.emptyState.classList.add('hidden');
    els.submissionsCount.textContent = `${state.submissions.length} submission${state.submissions.length === 1 ? '' : 's'}`;

    if (!state.submissions.length) {
      els.submissionsList.innerHTML = '<div class="card subtle">No teacher responses yet. Share the link and new submissions will appear here automatically.</div>';
      return;
    }

    els.submissionsList.innerHTML = state.submissions.map((submission) => {
      const days = Array.isArray(submission.availability?.days) ? submission.availability.days.join(', ') : '—';
      const periods = Array.isArray(submission.availability?.periods) ? submission.availability.periods.join(', ') : '—';
      const subjects = Array.isArray(submission.subjects) ? submission.subjects.join(', ') : '—';
      const classes = Array.isArray(submission.classes) ? submission.classes.join(', ') : '—';
      return `
        <article class="card submission-card">
          <div style="display:flex;justify-content:space-between;gap:1rem;align-items:start;flex-wrap:wrap;">
            <div>
              <strong>${escapeHtml(submission.teacher_name)}</strong>
              <div class="subtle">Submitted ${escapeHtml(formatDate(submission.submitted_at))}</div>
            </div>
            <div class="status-badge">${escapeHtml(submission.submission_status || 'submitted')}</div>
          </div>
          <div class="submission-grid">
            <div><span class="subtle">Subjects</span><div>${escapeHtml(subjects)}</div></div>
            <div><span class="subtle">Classes</span><div>${escapeHtml(classes)}</div></div>
            <div><span class="subtle">Available days</span><div>${escapeHtml(days)}</div></div>
            <div><span class="subtle">Available periods</span><div>${escapeHtml(periods)}</div></div>
          </div>
          <div><span class="subtle">Constraints / preferences</span><div>${escapeHtml(submission.constraints_notes || 'No extra notes provided.')}</div></div>
        </article>`;
    }).join('');
  }

  function renderCollaborationPanel() {
    const project = state.currentProject;
    const status = getLinkStatus(project);

    els.selectedProjectName.textContent = project ? project.school_name : 'Select a timetable project';
    els.selectedProjectMeta.textContent = project ? `${project.term} • ${project.session_name}` : 'Choose a project from Recent Projects to manage its shareable response link and live submissions.';
    els.linkStatusBadge.textContent = status.label;
    els.shareShell.classList.toggle('hidden', !project);
    els.emptyState.classList.toggle('hidden', Boolean(project));

    if (!project) {
      els.shareLinkDisplay.value = '';
      els.toggleShareLink.textContent = 'Open Submissions';
      els.copyShareLink.disabled = true;
      return;
    }

    els.shareLinkDisplay.value = project.share_token ? buildShareUrl(project.share_token) : '';
    els.copyShareLink.disabled = !project.share_token;
    els.toggleShareLink.textContent = status.isOpen ? 'Close Submissions' : 'Open Submissions';
    els.generateShareLink.textContent = project.share_token ? 'Refresh Shareable Link' : 'Generate Shareable Link';
  }

  function setCurrentProject(project, { openEditor = false } = {}) {
    state.currentProject = project;
    state.submissions = [];
    renderCollaborationPanel();
    renderSubmissions();
    subscribeToSubmissions();
    loadSubmissions();
    if (openEditor && project?.generated_timetable_json?.master) {
      renderGrid(project.generated_timetable_json.master);
      modal('timetable-modal', true);
    }
  }

  async function loadProjects() {
    const { data, error } = await supabase.from('timetable_projects').select('*').eq('user_id', user.id).order('updated_at', { ascending: false }).limit(12);
    if (error) return toast(error.message, 'error');
    const projects = data || [];

    if (state.currentProject?.id) {
      const refreshed = projects.find((project) => project.id === state.currentProject.id);
      if (refreshed) state.currentProject = refreshed;
    }

    els.projectList.innerHTML = projects.map((project) => {
      const status = getLinkStatus(project);
      const projectPayload = JSON.stringify(project).replace(/'/g, '&apos;');
      return `
        <div class="card">
          <div style="display:flex;justify-content:space-between;gap:1rem;align-items:start;flex-wrap:wrap;">
            <div>
              <strong>${escapeHtml(project.school_name)}</strong>
              <div class="subtle">${escapeHtml(project.term)} • ${escapeHtml(project.session_name)}</div>
              <div class="subtle">${escapeHtml(status.label)}</div>
            </div>
            <div style="display:flex;gap:.75rem;flex-wrap:wrap;">
              <button class="btn btn-secondary" data-manage-project='${projectPayload}'>Manage Link</button>
              <button class="btn btn-primary" data-open-project='${projectPayload}'>Open Editor</button>
            </div>
          </div>
        </div>`;
    }).join('') || '<div class="card subtle">No timetable projects yet.</div>';

    document.querySelectorAll('[data-manage-project]').forEach((button) => {
      button.addEventListener('click', () => {
        setCurrentProject(JSON.parse(button.dataset.manageProject.replace(/&apos;/g, "'")));
        document.getElementById('project-collaboration-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    document.querySelectorAll('[data-open-project]').forEach((button) => {
      button.addEventListener('click', () => setCurrentProject(JSON.parse(button.dataset.openProject.replace(/&apos;/g, "'")), { openEditor: true }));
    });

    renderCollaborationPanel();
  }

  async function updateProject(patch) {
    if (!state.currentProject?.id) return toast('Select a project first.', 'error');
    const { data, error } = await supabase.from('timetable_projects').update(patch).eq('id', state.currentProject.id).select('*').single();
    if (error) return toast(error.message, 'error');
    state.currentProject = data;
    renderCollaborationPanel();
    await loadProjects();
    return data;
  }

  document.getElementById('close-timetable-modal')?.addEventListener('click', () => modal('timetable-modal', false));
  document.getElementById('close-cell-modal')?.addEventListener('click', () => modal('cell-modal', false));

  document.getElementById('save-cell')?.addEventListener('click', async () => {
    const key = document.getElementById('cell-key').value;
    const master = { ...(state.currentProject?.generated_timetable_json?.master || {}) };
    master[key] = {
      subject: document.getElementById('cell-subject').value,
      teacher: document.getElementById('cell-teacher').value,
      className: document.getElementById('cell-class').value
    };
    modal('cell-modal', false);
    await persistGrid(master);
  });

  els.timetableForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    payload.classes = splitList(payload.classes);
    payload.teachers = splitList(payload.teachers);
    payload.subjects = splitList(payload.subjects);
    payload.schoolDays = splitList(payload.school_days);
    payload.periods = splitList(payload.periods);
    payload.teacherAvailability = payload.teacher_availability?.trim() || '';
    payload.constraintPreferences = payload.constraint_preferences?.trim() || '';
    payload.prefilledTeacherResponses = state.submissions;
    payload.provider = window.SWIFTCIPHER_CONFIG.DEFAULT_AI_PROVIDER || 'openai';
    try {
      const result = await invokeFunction('ai-generate-timetable', payload);
      toast('Timetable generated successfully.');
      setCurrentProject(result.project, { openEditor: true });
      await loadProjects();
    } catch (error) {
      toast(error.message, 'error');
      if (error.message.includes('free plan')) document.querySelector('[data-free-limit]').classList.remove('hidden');
    }
  });

  document.getElementById('request-timetable-export')?.addEventListener('click', async () => {
    if (!state.currentProject?.id) return toast('Open a timetable project before exporting.', 'error');
    const format = document.getElementById('timetable-export-format').value;
    try {
      const result = await invokeFunction('export-document', { entityType: 'timetable', entityId: state.currentProject.id, format });
      toast('Export created successfully.');
      if (result?.file?.downloadUrl) window.open(result.file.downloadUrl, '_blank');
    } catch (error) {
      toast(error.message, 'error');
    }
  });

  els.generateShareLink?.addEventListener('click', async () => {
    if (!state.currentProject) return toast('Select a project first.', 'error');
    const confirmed = state.currentProject.share_token ? confirm('Refresh the current shareable link? The old link will stop working.') : true;
    if (!confirmed) return;
    await updateProject({ share_token: generateShareToken(), is_link_active: true });
    toast('Shareable link is ready.');
  });

  els.toggleShareLink?.addEventListener('click', async () => {
    if (!state.currentProject) return toast('Select a project first.', 'error');
    if (!state.currentProject.share_token) return toast('Generate a shareable link first.', 'error');
    await updateProject({ is_link_active: !state.currentProject.is_link_active });
    toast(state.currentProject.is_link_active ? 'Submissions opened.' : 'Submissions closed.');
  });

  els.copyShareLink?.addEventListener('click', async () => {
    if (!els.shareLinkDisplay.value) return toast('Generate a shareable link first.', 'error');
    try {
      await navigator.clipboard.writeText(els.shareLinkDisplay.value);
      toast('Shareable link copied.');
    } catch {
      els.shareLinkDisplay.select();
      document.execCommand('copy');
      toast('Shareable link copied.');
    }
  });

  els.prefillFromSubmissions?.addEventListener('click', () => {
    if (!state.currentProject) return toast('Select a project first.', 'error');
    if (!state.submissions.length) return toast('There are no teacher responses to use yet.', 'error');

    const schoolName = els.timetableForm.querySelector('[name="school_name"]');
    const sessionName = els.timetableForm.querySelector('[name="session_name"]');
    const term = els.timetableForm.querySelector('[name="term"]');
    const classes = els.timetableForm.querySelector('[name="classes"]');
    const teachers = els.timetableForm.querySelector('[name="teachers"]');
    const subjects = els.timetableForm.querySelector('[name="subjects"]');
    const schoolDays = els.timetableForm.querySelector('[name="school_days"]');
    const periods = els.timetableForm.querySelector('[name="periods"]');

    const teacherNames = unique([...state.currentProject.teachers || [], ...state.submissions.map((item) => item.teacher_name)]);
    const subjectNames = unique([...(state.currentProject.subjects || []), ...state.submissions.flatMap((item) => Array.isArray(item.subjects) ? item.subjects : [])]);
    const classNames = unique([...(state.currentProject.classes || []), ...state.submissions.flatMap((item) => Array.isArray(item.classes) ? item.classes : [])]);
    const availabilityLines = state.submissions.map((item) => {
      const days = Array.isArray(item.availability?.days) ? item.availability.days.join(', ') : '—';
      const periodList = Array.isArray(item.availability?.periods) ? item.availability.periods.join(', ') : '—';
      return `${item.teacher_name}: days [${days}] | periods [${periodList}]`;
    });
    const constraintLines = state.submissions.map((item) => `- ${item.teacher_name}: ${item.constraints_notes || 'No extra constraint provided.'}`);

    schoolName.value = state.currentProject.school_name || schoolName.value;
    sessionName.value = state.currentProject.session_name || sessionName.value;
    term.value = state.currentProject.term || term.value;
    classes.value = classNames.join(', ');
    teachers.value = teacherNames.join(', ');
    subjects.value = subjectNames.join(', ');
    schoolDays.value = (state.currentProject.school_days || []).join(', ');
    periods.value = (state.currentProject.periods || []).join(', ');
    els.teacherAvailability.value = availabilityLines.join('\n');
    els.constraintPreferences.value = constraintLines.join('\n');
    toast('Teacher responses added to the generator. Review and edit before generating.');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  await loadProjects();
});
