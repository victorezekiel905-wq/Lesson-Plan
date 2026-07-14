import { bootTheme, bindThemeToggle, toast, modal, guardConfigured, formatDate } from './ui.js';
import { supabase, ensureAuth, invokeFunction, getActiveSubscription, getProfile } from './supabase-client.js';

bootTheme();
window.addEventListener('DOMContentLoaded', async () => {
  bindThemeToggle();
  guardConfigured();
  const user = await ensureAuth();
  if (!user || !supabase) return;

  const state = {
    activeGeneration: null,
    pollTimer: null,
    channel: null,
    cooldownTimer: null,
    quota: null,
    usedThisCycle: 0
  };

  const els = {
    form: document.getElementById('video-generation-form'),
    generateButton: document.getElementById('generate-video-button'),
    freeLimit: document.querySelector('[data-free-limit]'),
    cooldownBanner: document.querySelector('[data-cooldown-banner]'),
    cooldownTimerEl: document.querySelector('[data-cooldown-timer]'),
    activePanel: document.querySelector('[data-active-generation-panel]'),
    stageBadge: document.querySelector('[data-generation-stage]'),
    etaLabel: document.querySelector('[data-generation-eta]'),
    progressFill: document.querySelector('[data-generation-progress-fill]'),
    progressLabel: document.querySelector('[data-generation-progress-label]'),
    previewShell: document.querySelector('[data-preview-shell]'),
    historyGrid: document.querySelector('[data-video-history]'),
    historyUsage: document.querySelector('[data-history-usage]'),
    modalBody: document.querySelector('[data-video-modal-body]')
  };

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

  const subscription = await getActiveSubscription(user.id).catch(() => null);
  document.querySelector('[data-plan-banner]').textContent = subscription?.plan_name ? subscription.plan_name.replace(/_/g, ' ') : 'Free Plan';

  async function refreshCooldownBanner() {
    const { data: cooldown } = await supabase.rpc('active_video_cooldown').catch(() => ({ data: null }));
    stopCooldownTimer();
    if (cooldown && cooldown.cooldown_end && new Date(cooldown.cooldown_end).getTime() > Date.now()) {
      showCooldownBanner(cooldown.cooldown_end);
    } else {
      els.cooldownBanner.classList.add('hidden');
    }
  }

  function stopCooldownTimer() {
    if (state.cooldownTimer) {
      clearInterval(state.cooldownTimer);
      state.cooldownTimer = null;
    }
  }

  function showCooldownBanner(cooldownEndIso) {
    els.cooldownBanner.classList.remove('hidden');
    els.generateButton.disabled = true;
    const tick = () => {
      const remainingMs = new Date(cooldownEndIso).getTime() - Date.now();
      if (remainingMs <= 0) {
        els.cooldownBanner.classList.add('hidden');
        els.generateButton.disabled = false;
        stopCooldownTimer();
        return;
      }
      const hours = Math.floor(remainingMs / 3600000);
      const minutes = Math.floor((remainingMs % 3600000) / 60000);
      const seconds = Math.floor((remainingMs % 60000) / 1000);
      els.cooldownTimerEl.textContent = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    };
    tick();
    state.cooldownTimer = setInterval(tick, 1000);
  }

  async function loadQuotaUsage() {
    const [{ data: quotaSetting }, { count }] = await Promise.all([
      supabase.from('settings').select('value').eq('key', 'video_generation_quota').maybeSingle(),
      supabase.from('video_generations').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('created_at', new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString())
    ]);
    state.usedThisCycle = count || 0;
    const planName = subscription?.plan_name;
    const quota = planName && quotaSetting?.value ? quotaSetting.value[planName] : null;
    els.historyUsage.textContent = quota ? `${state.usedThisCycle} / ${quota} generations used this cycle` : `${state.usedThisCycle} generations`;
  }

  function stageLabel(status) {
    return {
      queued: 'Queued', initializing: 'Initializing', generating: 'Generating',
      rendering: 'Rendering', encoding: 'Encoding', completed: 'Completed',
      failed: 'Failed', cancelled: 'Cancelled'
    }[status] || status;
  }

  function renderProgress(generation) {
    els.activePanel.style.display = 'block';
    els.stageBadge.textContent = stageLabel(generation.status);
    els.stageBadge.classList.toggle('status-neutral', ['failed', 'cancelled'].includes(generation.status));
    els.etaLabel.textContent = generation.estimated_seconds_remaining ? `~${generation.estimated_seconds_remaining}s remaining` : '';
    const percent = Math.max(0, Math.min(100, generation.progress_percent || 0));
    els.progressFill.style.width = `${percent}%`;
    els.progressLabel.textContent = `${percent}%`;

    if (generation.status === 'completed') {
      renderPreview(generation);
      stopPolling();
      toast('Video generation completed.');
      loadHistory();
      loadQuotaUsage();
    } else if (generation.status === 'failed') {
      stopPolling();
      toast(generation.error_message || 'Video generation failed.', 'error');
      loadHistory();
    } else if (generation.status === 'cancelled') {
      stopPolling();
      loadHistory();
    }
  }

  async function resolveDownloadUrl(generation) {
    if (generation.storage_path) {
      const { data } = await supabase.storage.from(generation.storage_bucket || 'videos').createSignedUrl(generation.storage_path, 3600).catch(() => ({ data: null }));
      if (data?.signedUrl) return data.signedUrl;
    }
    return generation.provider_download_url || generation.preview_url || null;
  }

  async function renderPreview(generation) {
    const downloadUrl = await resolveDownloadUrl(generation);
    els.previewShell.innerHTML = `
      <video class="video-preview-frame" src="${escapeHtml(generation.preview_url || downloadUrl || '')}" controls></video>
      <div style="display:flex;gap:.6rem;flex-wrap:wrap;margin-top:1rem;">
        <a class="btn btn-primary" href="${escapeHtml(downloadUrl || '#')}" target="_blank" rel="noopener" data-download-video="${generation.id}">Download</a>
        <button class="btn btn-secondary" data-regenerate-video='${JSON.stringify({ prompt: generation.prompt, negative_prompt: generation.negative_prompt, video_style: generation.video_style, aspect_ratio: generation.aspect_ratio, resolution: generation.resolution, duration_seconds: generation.duration_seconds, frame_rate: generation.frame_rate }).replace(/'/g, '&apos;')}'>Regenerate</button>
        <button class="btn btn-secondary" data-copy-prompt="${escapeHtml(generation.prompt)}">Copy Prompt</button>
        <button class="btn btn-danger" data-delete-video="${generation.id}">Delete</button>
      </div>`;
    bindPreviewActions();
  }

  function bindPreviewActions() {
    els.previewShell.querySelectorAll('[data-download-video]').forEach((link) => link.addEventListener('click', async () => {
      await supabase.from('video_download_history').insert({ video_generation_id: link.dataset.downloadVideo, user_id: user.id });
    }));
    els.previewShell.querySelectorAll('[data-copy-prompt]').forEach((button) => button.addEventListener('click', () => {
      navigator.clipboard?.writeText(button.dataset.copyPrompt.replace(/&apos;/g, "'"));
      toast('Prompt copied.');
    }));
    els.previewShell.querySelectorAll('[data-delete-video]').forEach((button) => button.addEventListener('click', async () => {
      const { error } = await supabase.from('video_generations').delete().eq('id', button.dataset.deleteVideo);
      if (error) return toast(error.message, 'error');
      toast('Video deleted.');
      els.previewShell.innerHTML = '';
      loadHistory();
    }));
    els.previewShell.querySelectorAll('[data-regenerate-video]').forEach((button) => button.addEventListener('click', () => {
      const payload = JSON.parse(button.dataset.regenerateVideo.replace(/&apos;/g, "'"));
      populateForm(payload);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }));
  }

  function populateForm(payload) {
    const form = els.form;
    form.prompt.value = payload.prompt || '';
    form.negative_prompt.value = payload.negative_prompt || '';
    if (payload.video_style) form.video_style.value = payload.video_style;
    if (payload.aspect_ratio) form.aspect_ratio.value = payload.aspect_ratio;
    if (payload.resolution) form.resolution.value = payload.resolution;
    if (payload.duration_seconds) form.duration_seconds.value = payload.duration_seconds;
    if (payload.frame_rate) form.frame_rate.value = payload.frame_rate;
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    if (state.channel) {
      supabase.removeChannel(state.channel);
      state.channel = null;
    }
  }

  function subscribeRealtime(generationId) {
    state.channel = supabase
      .channel(`video_generations_${generationId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'video_generations', filter: `id=eq.${generationId}` }, (payload) => {
        renderProgress(payload.new);
      })
      .subscribe();
  }

  function startPolling(generationId, intervalSeconds) {
    stopPolling();
    subscribeRealtime(generationId);
    const intervalMs = Math.max(3, intervalSeconds || 6) * 1000;
    state.pollTimer = setInterval(async () => {
      try {
        const result = await invokeFunction('check-video-status', { generationId });
        if (result?.generation) renderProgress(result.generation);
      } catch (error) {
        // Automatic retry: swallow transient errors, next tick tries again.
        console.warn('Video status poll failed, will retry:', error.message);
      }
    }, intervalMs);
  }

  async function loadHistory() {
    const { data, error } = await supabase.from('video_generations').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(12);
    if (error) return toast(error.message, 'error');
    els.historyGrid.innerHTML = (data || []).map((item) => `
      <div class="card">
        <div class="status-badge ${['failed', 'cancelled'].includes(item.status) ? 'status-neutral' : ''}">${stageLabel(item.status)}</div>
        <h4 style="margin:.6rem 0 .3rem;">${escapeHtml((item.prompt || '').slice(0, 60))}${item.prompt?.length > 60 ? '…' : ''}</h4>
        <div class="subtle">${item.resolution} • ${item.duration_seconds}s • ${formatDate(item.created_at)}</div>
        <div style="display:flex;gap:.5rem;margin-top:.75rem;flex-wrap:wrap;">
          <button class="btn btn-secondary" data-open-video='${JSON.stringify(item).replace(/'/g, '&apos;')}'>Open</button>
        </div>
      </div>`).join('') || `
      <div class="card empty-state">
        <img src="../assets/img/illustrations/empty-lessons.svg" alt="" width="140" height="118" style="max-width:140px;" />
        <h4>No videos yet</h4>
        <p class="subtle">Generate your first AI video above.</p>
      </div>`;

    document.querySelectorAll('[data-open-video]').forEach((button) => button.addEventListener('click', async () => {
      const item = JSON.parse(button.dataset.openVideo.replace(/&apos;/g, "'"));
      const downloadUrl = await resolveDownloadUrl(item);
      els.modalBody.innerHTML = `
        ${item.status === 'completed' ? `<video class="video-preview-frame" src="${escapeHtml(item.preview_url || downloadUrl || '')}" controls></video>` : `<div class="status-badge">${stageLabel(item.status)}</div>`}
        <p style="margin-top:1rem;"><strong>Prompt:</strong> ${escapeHtml(item.prompt)}</p>
        ${item.negative_prompt ? `<p><strong>Negative prompt:</strong> ${escapeHtml(item.negative_prompt)}</p>` : ''}
        <p class="subtle">${item.resolution} • ${item.aspect_ratio} • ${item.duration_seconds}s • ${item.frame_rate || 24}fps</p>
        ${item.file_size_bytes ? `<p class="subtle">File size: ${(item.file_size_bytes / (1024 * 1024)).toFixed(1)} MB</p>` : ''}
        ${item.generation_time_ms ? `<p class="subtle">Generation time: ${(item.generation_time_ms / 1000).toFixed(1)}s</p>` : ''}
        <div style="display:flex;gap:.6rem;flex-wrap:wrap;margin-top:1rem;">
          ${downloadUrl ? `<a class="btn btn-primary" href="${escapeHtml(downloadUrl)}" target="_blank" rel="noopener">Download</a>` : ''}
          <button class="btn btn-secondary" data-modal-copy-prompt="${escapeHtml(item.prompt)}">Copy Prompt</button>
          <button class="btn btn-secondary" data-modal-regenerate='${JSON.stringify(item).replace(/'/g, '&apos;')}'>Regenerate</button>
          <button class="btn btn-danger" data-modal-delete="${item.id}">Delete</button>
        </div>`;
      els.modalBody.querySelector('[data-modal-copy-prompt]')?.addEventListener('click', (event) => {
        navigator.clipboard?.writeText(event.currentTarget.dataset.modalCopyPrompt);
        toast('Prompt copied.');
      });
      els.modalBody.querySelector('[data-modal-delete]')?.addEventListener('click', async (event) => {
        const { error } = await supabase.from('video_generations').delete().eq('id', event.currentTarget.dataset.modalDelete);
        if (error) return toast(error.message, 'error');
        toast('Video deleted.');
        modal('video-modal', false);
        loadHistory();
      });
      els.modalBody.querySelector('[data-modal-regenerate]')?.addEventListener('click', (event) => {
        const payload = JSON.parse(event.currentTarget.dataset.modalRegenerate.replace(/&apos;/g, "'"));
        populateForm(payload);
        modal('video-modal', false);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
      modal('video-modal', true);
    }));
  }

  document.getElementById('close-video-modal')?.addEventListener('click', () => modal('video-modal', false));

  els.form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    els.freeLimit.classList.add('hidden');
    const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
    payload.duration_seconds = Number(payload.duration_seconds);
    payload.frame_rate = Number(payload.frame_rate) || 24;
    if (payload.seed) payload.seed = Number(payload.seed);
    else delete payload.seed;

    els.generateButton.disabled = true;
    els.generateButton.textContent = 'Starting…';
    try {
      const result = await invokeFunction('submit-video-generation', payload);
      toast('Video generation started.');
      state.activeGeneration = result.generation;
      renderProgress(result.generation);
      startPolling(result.generation.id, result.polling_interval_seconds);
      loadQuotaUsage();
    } catch (error) {
      toast(error.message, 'error');
      if (error.message.includes('free AI video generation')) {
        els.freeLimit.classList.remove('hidden');
      }
      if (error.message.toLowerCase().includes('cooldown')) {
        refreshCooldownBanner();
      }
    } finally {
      els.generateButton.disabled = false;
      els.generateButton.textContent = 'Generate Video';
    }
  });

  const profile = await getProfile(user.id).catch(() => null);
  const hasActivePremium = Boolean(subscription && subscription.plan_name !== 'free');
  if (!hasActivePremium && profile?.video_free_generation_used) {
    els.freeLimit.classList.remove('hidden');
    els.generateButton.disabled = true;
  }

  await refreshCooldownBanner();
  await loadQuotaUsage();
  await loadHistory();
});
