import { bootTheme, bindThemeToggle, toast, guardConfigured } from './ui.js';
import { invokeFunction } from './supabase-client.js';

bootTheme();
window.addEventListener('DOMContentLoaded', async () => {
  bindThemeToggle();
  guardConfigured();

  const title = document.querySelector('[data-response-title]');
  const copy = document.querySelector('[data-response-copy]');
  const status = document.querySelector('[data-response-status]');
  const dayOptions = document.querySelector('[data-day-options]');
  const periodOptions = document.querySelector('[data-period-options]');
  const form = document.getElementById('timetable-response-form');
  const successPanel = document.querySelector('[data-success-panel]');

  const params = new URLSearchParams(window.location.search);
  const token = params.get('t');

  const renderChecks = (container, name, values = []) => {
    container.innerHTML = values.map((value, index) => `
      <label class="chip-option" for="${name}-${index}">
        <input id="${name}-${index}" type="checkbox" name="${name}" value="${value}" />
        <span>${value}</span>
      </label>`).join('');
  };

  const setStatus = (message, show = true) => {
    status.textContent = message;
    status.classList.toggle('hidden', !show);
  };

  if (!token) {
    title.textContent = 'This timetable link is incomplete.';
    copy.textContent = 'Please return to your school and ask for the full timetable response link.';
    setStatus('Missing timetable token.');
    form.classList.add('hidden');
    return;
  }

  try {
    const result = await invokeFunction('submit-timetable-response', { action: 'meta', token });
    const project = result?.project;
    title.textContent = `${project.school_name} — ${project.term}`;
    copy.textContent = `Please share the subjects, classes, availability and any timetable constraints for ${project.session_name}. This form does not require a login.`;
    renderChecks(dayOptions, 'available_days', project.school_days || []);
    renderChecks(periodOptions, 'available_periods', project.periods || []);
    if (!result?.open) {
      setStatus('This timetable response link is currently closed. Please contact your school administrator.');
      form.querySelectorAll('input, textarea, button').forEach((field) => { field.disabled = true; });
    }
  } catch (error) {
    title.textContent = 'This timetable link is not available.';
    copy.textContent = 'It may be invalid, expired or temporarily closed.';
    setStatus(error.message || 'Unable to load timetable response form.');
    form.classList.add('hidden');
    return;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const payload = {
      action: 'submit',
      token,
      teacher_name: String(data.get('teacher_name') || '').trim(),
      subjects: String(data.get('subjects') || '').split(/[,\n]/).map((item) => item.trim()).filter(Boolean),
      classes: String(data.get('classes') || '').split(/[,\n]/).map((item) => item.trim()).filter(Boolean),
      availability: {
        days: data.getAll('available_days').map((item) => String(item)),
        periods: data.getAll('available_periods').map((item) => String(item))
      },
      constraints_notes: String(data.get('constraints_notes') || '').trim()
    };

    try {
      await invokeFunction('submit-timetable-response', payload);
      form.reset();
      successPanel.classList.remove('hidden');
      setStatus('Your response has been sent successfully.');
      toast('Timetable response submitted successfully.');
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    } catch (error) {
      toast(error.message || 'Unable to submit timetable response.', 'error');
      setStatus(error.message || 'Unable to submit timetable response.');
    }
  });
});
