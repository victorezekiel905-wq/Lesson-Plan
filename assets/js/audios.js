import { bootTheme, bindThemeToggle, toast, modal, guardConfigured, formatDate } from './ui.js';
import { supabase, ensureAuth, invokeFunction, getActiveSubscription, getProfile } from './supabase-client.js';

bootTheme();
window.addEventListener('DOMContentLoaded', async () => {
  bindThemeToggle();
  guardConfigured();
  const user = await ensureAuth();
  if (!user || !supabase) return;

  const state = {
    pollTimer: null,
    channel: null,
    cooldownTimer: null,
    extracted: null, // { source_text, source_file_name, source_file_path, source_file_type }
    voices: []
  };

  const els = {
    fileInput: document.getElementById('document-file-input'),
    extractButton: document.getElementById('extract-text-button'),
    extractStatus: document.querySelector('[data-extract-status]'),
    sourceTextArea: document.getElementById('source-text-area'),
    charCount: document.querySelector('[data-character-count]'),
    genderFilter: document.getElementById('gender-filter'),
    accentFilter: document.getElementById('accent-filter'),
    voiceSelect: document.getElementById('voice-select'),
    voiceSamplePlayer: document.getElementById('voice-sample-player'),
    speakingRateInput: document.getElementById('speaking-rate-input'),
    pitchInput: document.getElementById('pitch-input'),
    outputFormatSelect: document.getElementById('output-format-select'),
    generateButton: document.getElementById('generate-audio-button'),
    freeLimit: document.querySelector('[data-free-limit]'),
    cooldownBanner: document.querySelector('[data-cooldown-banner]'),
    cooldownTimerEl: document.querySelector('[data-cooldown-timer]'),
    activePanel: document.querySelector('[data-active-generation-panel]'),
    stageBadge: document.querySelector('[data-generation-stage]'),
    progressFill: document.querySelector('[data-generation-progress-fill]'),
    previewShell: document.querySelector('[data-preview-shell]'),
    historyGrid: document.querySelector('[data-audio-history]'),
    historyUsage: document.querySelector('[data-history-usage]'),
    modalBody: document.querySelector('[data-audio-modal-body]')
  };

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

  const subscription = await getActiveSubscription(user.id).catch(() => null);
  document.querySelector('[data-plan-banner]').textContent = subscription?.plan_name ? subscription.plan_name.replace(/_/g, ' ') : 'Free Plan';

  els.sourceTextArea.addEventListener('input', () => {
    els.charCount.textContent = `${els.sourceTextArea.value.length.toLocaleString()} characters`;
  });

  async function refreshCooldownBanner() {
    const { data: cooldown } = await supabase.rpc('active_audio_cooldown').catch(() => ({ data: null }));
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
      supabase.from('settings').select('value').eq('key', 'audio_generation_quota').maybeSingle(),
      supabase.from('audio_generations').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('created_at', new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString())
    ]);
    const usedThisCycle = count || 0;
    const planName = subscription?.plan_name;
    const quota = planName && quotaSetting?.value ? quotaSetting.value[planName] : null;
    els.historyUsage.textContent = quota ? `${usedThisCycle} / ${quota} generations used this cycle` : `${usedThisCycle} generations`;
  }

  // ---------- Voice picker ----------
  async function loadVoices() {
    const { data, error } = await supabase.from('audio_voices').select('*').eq('is_active', true).order('label', { ascending: true });
    if (error) return toast(error.message, 'error');
    state.voices = data || [];
    renderVoiceOptions();
  }

  function renderVoiceOptions() {
    const gender = els.genderFilter.value;
    const accent = els.accentFilter.value;
    const filtered = state.voices.filter((voice) => (!gender || voice.gender === gender) && (!accent || voice.accent === accent));
    els.voiceSelect.innerHTML = filtered.length
      ? filtered.map((voice) => `<option value="${escapeHtml(voice.voice_id)}">${escapeHtml(voice.label)}</option>`).join('')
      : '<option value="">No voices match this filter</option>';
    updateVoiceSample();
  }

  function updateVoiceSample() {
    const selected = state.voices.find((voice) => voice.voice_id === els.voiceSelect.value);
    if (selected?.sample_url) {
      els.voiceSamplePlayer.src = selected.sample_url;
      els.voiceSamplePlayer.style.display = 'block';
    } else {
      els.voiceSamplePlayer.style.display = 'none';
    }
  }

  els.genderFilter.addEventListener('change', renderVoiceOptions);
  els.accentFilter.addEventListener('change', renderVoiceOptions);
  els.voiceSelect.addEventListener('change', updateVoiceSample);

  // ---------- Document extraction ----------
  els.extractButton.addEventListener('click', async () => {
    const file = els.fileInput.files[0];
    if (!file) return toast('Choose a document first.', 'error');
    els.extractButton.disabled = true;
    els.extractButton.textContent = 'Extracting…';
    els.extractStatus.textContent = 'Extracting text on the server…';
    try {
      const formData = new FormData();
      formData.append('file', file);
      const { data: { session } } = await supabase.auth.getSession();
      const config = window.SWIFTCIPHER_CONFIG || {};
      const response = await fetch(`${config.SUPABASE_URL}/functions/v1/extract-document-text`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session?.access_token || ''}` },
        body: formData
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Text extraction failed.');
      state.extracted = result;
      els.sourceTextArea.value = result.source_text;
      els.charCount.textContent = `${result.source_text.length.toLocaleString()} characters`;
      els.extractStatus.textContent = `Extracted from ${result.source_file_name}. Review and edit below before generating.`;
      toast('Text extracted. Review it below before generating.');
    } catch (error) {
      els.extractStatus.textContent = '';
      toast(error.message, 'error');
    } finally {
      els.extractButton.disabled = false;
      els.extractButton.textContent = 'Extract Text';
    }
  });

  function stageLabel(status) {
    return {
      queued: 'Queued', extracting: 'Extracting', generating: 'Generating',
      encoding: 'Encoding', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled'
    }[status] || status;
  }

  function renderProgress(generation) {
    els.activePanel.style.display = 'block';
    els.stageBadge.textContent = stageLabel(generation.status);
    els.stageBadge.classList.toggle('status-neutral', ['failed', 'cancelled'].includes(generation.status));
    const percent = generation.status === 'completed' ? 100 : ['generating', 'encoding'].includes(generation.status) ? 60 : 20;
    els.progressFill.style.width = `${percent}%`;

    if (generation.status === 'completed') {
      renderPreview(generation);
      stopPolling();
      toast('Audio generation completed.');
      loadHistory();
      loadQuotaUsage();
    } else if (generation.status === 'failed') {
      stopPolling();
      toast(generation.error_message || 'Audio generation failed.', 'error');
      loadHistory();
    } else if (generation.status === 'cancelled') {
      stopPolling();
      loadHistory();
    }
  }

  async function resolveDownloadUrl(generation) {
    if (generation.storage_path) {
      const { data } = await supabase.storage.from(generation.storage_bucket || 'audio').createSignedUrl(generation.storage_path, 3600).catch(() => ({ data: null }));
      if (data?.signedUrl) return data.signedUrl;
    }
    return null;
  }

  async function renderPreview(generation) {
    const downloadUrl = await resolveDownloadUrl(generation);
    els.previewShell.innerHTML = `
      <audio class="audio-preview-frame" src="${escapeHtml(downloadUrl || '')}" controls></audio>
      <div style="display:flex;gap:.6rem;flex-wrap:wrap;margin-top:1rem;">
        <a class="btn btn-primary" href="${escapeHtml(downloadUrl || '#')}" target="_blank" rel="noopener" data-download-audio="${generation.id}">Download</a>
        <button class="btn btn-secondary" data-copy-text="${escapeHtml((generation.source_text || '').slice(0, 4000))}">Copy Text</button>
        <button class="btn btn-danger" data-delete-audio="${generation.id}">Delete</button>
      </div>`;
    bindPreviewActions();
  }

  function bindPreviewActions() {
    els.previewShell.querySelectorAll('[data-download-audio]').forEach((link) => link.addEventListener('click', async () => {
      await supabase.from('audio_download_history').insert({ audio_generation_id: link.dataset.downloadAudio, user_id: user.id });
    }));
    els.previewShell.querySelectorAll('[data-copy-text]').forEach((button) => button.addEventListener('click', () => {
      navigator.clipboard?.writeText(button.dataset.copyText);
      toast('Text copied.');
    }));
    els.previewShell.querySelectorAll('[data-delete-audio]').forEach((button) => button.addEventListener('click', async () => {
      const { error } = await supabase.from('audio_generations').delete().eq('id', button.dataset.deleteAudio);
      if (error) return toast(error.message, 'error');
      toast('Audio deleted.');
      els.previewShell.innerHTML = '';
      loadHistory();
    }));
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
      .channel(`audio_generations_${generationId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'audio_generations', filter: `id=eq.${generationId}` }, (payload) => {
        renderProgress(payload.new);
      })
      .subscribe();
  }

  function startPolling(generationId, intervalSeconds) {
    stopPolling();
    subscribeRealtime(generationId);
    const intervalMs = Math.max(3, intervalSeconds || 4) * 1000;
    state.pollTimer = setInterval(async () => {
      try {
        const result = await invokeFunction('check-audio-status', { generationId });
        if (result?.generation) renderProgress(result.generation);
      } catch (error) {
        // Automatic retry: swallow transient errors, next tick tries again.
        console.warn('Audio status poll failed, will retry:', error.message);
      }
    }, intervalMs);
  }

  async function loadHistory() {
    const { data, error } = await supabase.from('audio_generations').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(12);
    if (error) return toast(error.message, 'error');
    els.historyGrid.innerHTML = (data || []).map((item) => `
      <div class="card">
        <div class="status-badge ${['failed', 'cancelled'].includes(item.status) ? 'status-neutral' : ''}">${stageLabel(item.status)}</div>
        <h4 style="margin:.6rem 0 .3rem;">${escapeHtml((item.source_text || '').slice(0, 60))}${item.source_text?.length > 60 ? '…' : ''}</h4>
        <div class="subtle">${item.provider ? item.provider.replace(/_/g, ' ') : '—'} • ${item.output_format} • ${formatDate(item.created_at)}</div>
        <div style="display:flex;gap:.5rem;margin-top:.75rem;flex-wrap:wrap;">
          <button class="btn btn-secondary" data-open-audio='${JSON.stringify(item).replace(/'/g, '&apos;')}'>Open</button>
        </div>
      </div>`).join('') || `
      <div class="card empty-state">
        <img src="../assets/img/illustrations/empty-lessons.svg" alt="" width="140" height="118" style="max-width:140px;" />
        <h4>No audio yet</h4>
        <p class="subtle">Generate your first AI audio above.</p>
      </div>`;

    document.querySelectorAll('[data-open-audio]').forEach((button) => button.addEventListener('click', async () => {
      const item = JSON.parse(button.dataset.openAudio.replace(/&apos;/g, "'"));
      const downloadUrl = await resolveDownloadUrl(item);
      els.modalBody.innerHTML = `
        ${item.status === 'completed' ? `<audio class="audio-preview-frame" src="${escapeHtml(downloadUrl || '')}" controls></audio>` : `<div class="status-badge">${stageLabel(item.status)}</div>`}
        <p style="margin-top:1rem;"><strong>Source text:</strong> ${escapeHtml((item.source_text || '').slice(0, 400))}${item.source_text?.length > 400 ? '…' : ''}</p>
        <p class="subtle">${item.provider ? item.provider.replace(/_/g, ' ') : '—'} • ${item.gender || ''} ${item.accent || ''} • ${item.output_format}</p>
        ${item.file_size_bytes ? `<p class="subtle">File size: ${(item.file_size_bytes / (1024 * 1024)).toFixed(2)} MB</p>` : ''}
        ${item.generation_time_ms ? `<p class="subtle">Generation time: ${(item.generation_time_ms / 1000).toFixed(1)}s</p>` : ''}
        <div style="display:flex;gap:.6rem;flex-wrap:wrap;margin-top:1rem;">
          ${downloadUrl ? `<a class="btn btn-primary" href="${escapeHtml(downloadUrl)}" target="_blank" rel="noopener">Download</a>` : ''}
          <button class="btn btn-secondary" data-modal-copy-text="${escapeHtml((item.source_text || '').slice(0, 4000))}">Copy Text</button>
          <button class="btn btn-danger" data-modal-delete="${item.id}">Delete</button>
        </div>`;
      els.modalBody.querySelector('[data-modal-copy-text]')?.addEventListener('click', (event) => {
        navigator.clipboard?.writeText(event.currentTarget.dataset.modalCopyText);
        toast('Text copied.');
      });
      els.modalBody.querySelector('[data-modal-delete]')?.addEventListener('click', async (event) => {
        const { error } = await supabase.from('audio_generations').delete().eq('id', event.currentTarget.dataset.modalDelete);
        if (error) return toast(error.message, 'error');
        toast('Audio deleted.');
        modal('audio-modal', false);
        loadHistory();
      });
      modal('audio-modal', true);
    }));
  }

  document.getElementById('close-audio-modal')?.addEventListener('click', () => modal('audio-modal', false));

  els.generateButton.addEventListener('click', async () => {
    els.freeLimit.classList.add('hidden');
    const sourceText = els.sourceTextArea.value.trim();
    if (!sourceText) return toast('Extract or paste some text first.', 'error');
    if (!els.voiceSelect.value) return toast('Choose a voice first.', 'error');

    const payload = {
      source_text: sourceText,
      source_file_name: state.extracted?.source_file_name || null,
      source_file_path: state.extracted?.source_file_path || null,
      source_file_type: state.extracted?.source_file_type || null,
      voice_id: els.voiceSelect.value,
      speaking_rate: Number(els.speakingRateInput.value) || 1.0,
      pitch: els.pitchInput.value ? Number(els.pitchInput.value) : null,
      output_format: els.outputFormatSelect.value
    };

    els.generateButton.disabled = true;
    els.generateButton.textContent = 'Starting…';
    try {
      const result = await invokeFunction('submit-audio-generation', payload);
      toast('Audio generation started.');
      renderProgress(result.generation);
      if (result.generation.status !== 'completed' && result.generation.status !== 'failed') {
        startPolling(result.generation.id, result.polling_interval_seconds);
      }
      loadQuotaUsage();
    } catch (error) {
      toast(error.message, 'error');
      if (error.message.includes('free AI audio generation')) {
        els.freeLimit.classList.remove('hidden');
      }
      if (error.message.toLowerCase().includes('cooldown')) {
        refreshCooldownBanner();
      }
    } finally {
      els.generateButton.disabled = false;
      els.generateButton.textContent = 'Generate Audio';
    }
  });

  const profile = await getProfile(user.id).catch(() => null);
  const hasActivePremium = Boolean(subscription && subscription.plan_name !== 'free');
  if (!hasActivePremium && profile?.audio_free_generation_used) {
    els.freeLimit.classList.remove('hidden');
    els.generateButton.disabled = true;
  }

  await loadVoices();
  await refreshCooldownBanner();
  await loadQuotaUsage();
  await loadHistory();
});
