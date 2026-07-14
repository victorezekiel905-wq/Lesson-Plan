import { bootTheme, bindThemeToggle, toast, formatDate, formatCurrency, guardConfigured } from './ui.js';
import { supabase, ensureAuth, getProfile, invokeFunction, appRoute } from './supabase-client.js';

bootTheme();
window.addEventListener('DOMContentLoaded', async () => {
  bindThemeToggle();
  guardConfigured();
  const user = await ensureAuth();
  if (!user || !supabase) return;
  const profile = await getProfile(user.id);
  if (profile?.role !== 'ROLE_SUPER_ADMIN') {
    location.href = appRoute('dashboard.html');
    return;
  }

  async function loadAdminData() {
    const [profiles, subscriptions, payments, usage, settings, videoJobs, audioJobs, audioVoices] = await Promise.all([
      supabase.from('profiles').select('*').order('created_at', { ascending: false }).limit(50),
      supabase.from('subscriptions').select('*').order('created_at', { ascending: false }).limit(50),
      supabase.from('payments').select('*').order('created_at', { ascending: false }).limit(50),
      supabase.from('ai_usage').select('*').order('created_at', { ascending: false }).limit(50),
      supabase.from('settings').select('*').order('key', { ascending: true }),
      supabase.from('video_generations').select('*, profiles(email)').order('created_at', { ascending: false }).limit(30),
      supabase.from('audio_generations').select('*, profiles(email)').order('created_at', { ascending: false }).limit(30),
      supabase.from('audio_voices').select('*').order('provider', { ascending: true })
    ]);

    document.querySelector('[data-admin-audio-jobs]').innerHTML = (audioJobs.data || []).map((item) => `
      <tr>
        <td>${item.profiles?.email || item.user_id}</td>
        <td>${item.status}</td>
        <td>${item.provider ? item.provider.replace(/_/g, ' ') : '—'}</td>
        <td>${item.output_format}</td>
        <td>${formatDate(item.created_at)}</td>
      </tr>`).join('') || '<tr><td colspan="5">No audio generations yet.</td></tr>';

    function renderAudioVoicesTable() {
      document.querySelector('[data-admin-audio-voices]').innerHTML = (audioVoices.data || []).map((voice) => `
        <tr>
          <td>${voice.provider}</td>
          <td>${voice.voice_id}</td>
          <td>${voice.gender}</td>
          <td>${voice.accent}</td>
          <td>${voice.label}</td>
          <td>${voice.is_active ? 'Yes' : 'No'}</td>
          <td>
            <div style="display:flex;gap:.4rem;flex-wrap:wrap;">
              <button class="btn btn-secondary" data-toggle-voice="${voice.id}" data-active="${voice.is_active}">${voice.is_active ? 'Deactivate' : 'Activate'}</button>
              <button class="btn btn-danger" data-delete-voice="${voice.id}">Delete</button>
            </div>
          </td>
        </tr>`).join('') || '<tr><td colspan="7">No voices configured yet.</td></tr>';

      document.querySelectorAll('[data-toggle-voice]').forEach((button) => button.addEventListener('click', async () => {
        const isActive = button.dataset.active === 'true';
        const { error } = await supabase.from('audio_voices').update({ is_active: !isActive }).eq('id', button.dataset.toggleVoice);
        if (error) return toast(error.message, 'error');
        toast('Voice updated.');
        loadAdminData();
      }));
      document.querySelectorAll('[data-delete-voice]').forEach((button) => button.addEventListener('click', async () => {
        const { error } = await supabase.from('audio_voices').delete().eq('id', button.dataset.deleteVoice);
        if (error) return toast(error.message, 'error');
        toast('Voice deleted.');
        loadAdminData();
      }));
    }
    renderAudioVoicesTable();

    document.querySelector('[data-admin-video-jobs]').innerHTML = (videoJobs.data || []).map((item) => `
      <tr>
        <td>${item.profiles?.email || item.user_id}</td>
        <td>${item.status}</td>
        <td>${item.api_provider || '—'}</td>
        <td>${item.duration_seconds}s</td>
        <td>${formatDate(item.created_at)}</td>
      </tr>`).join('') || '<tr><td colspan="5">No video generations yet.</td></tr>';

    document.querySelector('[data-admin-users]').innerHTML = (profiles.data || []).map((item) => `
      <tr>
        <td>${item.full_name || '—'}<div class="subtle">${item.email}</div></td>
        <td>${item.role}</td>
        <td>${item.account_status}</td>
        <td>${item.free_credits_remaining ?? 0}</td>
        <td>
          <div style="display:flex;gap:.5rem;flex-wrap:wrap;">
            <button class="btn btn-secondary" data-admin-action="suspend" data-user-id="${item.id}">Suspend</button>
            <button class="btn btn-secondary" data-admin-action="reactivate" data-user-id="${item.id}">Reactivate</button>
            <button class="btn btn-secondary" data-admin-action="grant_premium" data-user-id="${item.id}">Grant Premium</button>
            <button class="btn btn-secondary" data-admin-action="reset_usage" data-user-id="${item.id}">Reset Usage</button>
            <button class="btn btn-secondary" data-admin-action="reset_video_free" data-user-id="${item.id}">Reset Video Free</button>
            <button class="btn btn-secondary" data-admin-action="reset_video_cooldown" data-user-id="${item.id}">Reset Cooldown</button>
            <button class="btn btn-secondary" data-admin-action="reset_audio_free" data-user-id="${item.id}">Reset Audio Free</button>
            <button class="btn btn-secondary" data-admin-action="reset_audio_cooldown" data-user-id="${item.id}">Reset Audio Cooldown</button>
          </div>
        </td>
      </tr>`).join('');

    document.querySelector('[data-admin-payments]').innerHTML = (payments.data || []).map((item) => `
      <tr>
        <td>${item.reference}</td>
        <td>${item.status}</td>
        <td>${formatCurrency(item.amount, item.currency || 'NGN')}</td>
        <td>${formatDate(item.created_at)}</td>
      </tr>`).join('');

    const totalRevenue = (payments.data || []).filter((item) => item.status === 'successful').reduce((sum, item) => sum + Number(item.amount || 0), 0);
    document.querySelector('[data-admin-revenue]').textContent = formatCurrency(totalRevenue, 'NGN');
    document.querySelector('[data-admin-subs]').textContent = subscriptions.data?.filter((item) => item.status === 'active').length || 0;
    document.querySelector('[data-admin-usage]').textContent = usage.data?.length || 0;

    document.querySelector('[data-settings-form]').value = JSON.stringify(settings.data || [], null, 2);

    document.querySelectorAll('[data-admin-action]').forEach((button) => button.addEventListener('click', async () => {
      try {
        await invokeFunction('admin-manage-user', { action: button.dataset.adminAction, targetUserId: button.dataset.userId });
        toast('Admin action applied.');
        loadAdminData();
      } catch (error) {
        toast(error.message, 'error');
      }
    }));
  }

  document.getElementById('announcement-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
    const { error } = await supabase.from('notifications').insert({
      title: payload.title,
      message: payload.message,
      user_id: user.id,
      is_global: true
    });
    if (error) return toast(error.message, 'error');
    toast('Announcement saved.');
    event.currentTarget.reset();
  });

  async function loadVideoApiSettings() {
    try {
      const { data, error } = await supabase.functions.invoke('save-video-api-settings', { method: 'GET' });
      if (error) throw error;
      const settings = data?.settings;
      const form = document.getElementById('video-api-settings-form');
      if (settings && form) {
        form.provider_name.value = settings.provider_name || '';
        form.api_url.value = settings.api_url || '';
        form.webhook_url.value = settings.webhook_url || '';
        form.default_model.value = settings.default_model || '';
        form.default_resolution.value = settings.default_resolution || '1080p';
        form.max_duration_seconds.value = settings.max_duration_seconds || 300;
        form.timeout_ms.value = settings.timeout_ms || 60000;
        form.retry_attempts.value = settings.retry_attempts || 2;
        form.polling_interval_seconds.value = settings.polling_interval_seconds || 6;
        form.custom_headers.value = settings.custom_headers ? JSON.stringify(settings.custom_headers) : '';
        document.querySelector('[data-video-api-key-status]').textContent = `API Key: ${settings.api_key_status || 'Not set'}`;
        document.querySelector('[data-video-api-token-status]').textContent = `Bearer Token: ${settings.bearer_token_status || 'Not set'}`;
      }
    } catch (error) {
      // Non-fatal: settings just haven't been configured yet.
    }
  }

  document.getElementById('video-api-settings-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget).entries());
    if (form.custom_headers) {
      try { form.custom_headers = JSON.parse(form.custom_headers); } catch { return toast('Custom headers must be valid JSON.', 'error'); }
    } else {
      delete form.custom_headers;
    }
    if (!form.api_key) delete form.api_key;
    if (!form.bearer_token) delete form.bearer_token;
    try {
      await invokeFunction('save-video-api-settings', form);
      toast('Video provider settings saved.');
      loadVideoApiSettings();
    } catch (error) {
      toast(error.message, 'error');
    }
  });
  loadVideoApiSettings();

  document.getElementById('settings-save')?.addEventListener('click', async () => {
    try {
      const rows = JSON.parse(document.querySelector('[data-settings-form]').value);
      for (const row of rows) {
        await supabase.from('settings').upsert(row, { onConflict: 'key' });
      }
      toast('Settings updated.');
    } catch (error) {
      toast(error.message, 'error');
    }
  });

  document.getElementById('add-audio-voice-button')?.addEventListener('click', async () => {
    const provider = prompt('Provider (amazon_polly, elevenlabs, google_tts):', 'amazon_polly');
    if (!provider) return;
    const voiceId = prompt('Voice ID (as used by the provider):');
    if (!voiceId) return;
    const gender = prompt('Gender (male/female):', 'female');
    const accent = prompt('Accent (nigerian/american/british):', 'nigerian');
    const label = prompt('Display label:', voiceId);
    const { error } = await supabase.from('audio_voices').insert({ provider, voice_id: voiceId, gender, accent, label: label || voiceId, is_active: true });
    if (error) return toast(error.message, 'error');
    toast('Voice added.');
    loadAdminData();
  });

  const AUDIO_PROVIDER_LABELS = { amazon_polly: 'Amazon Polly', elevenlabs: 'ElevenLabs', google_tts: 'Google Cloud TTS' };

  function audioProviderFormMarkup(providerName) {
    return `
      <form data-audio-provider-form="${providerName}" style="display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));border:1px solid var(--line);border-radius:var(--r-lg,14px);padding:1rem;">
        <div style="grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;">
          <strong>${AUDIO_PROVIDER_LABELS[providerName] || providerName}</strong>
          <label class="subtle" style="display:flex;align-items:center;gap:.4rem;"><input type="checkbox" name="is_active" /> Active</label>
        </div>
        <input class="input" name="api_url" placeholder="API URL" />
        <input class="input" name="api_key" placeholder="API Key — leave blank to keep current" type="password" />
        <input class="input" name="bearer_token" placeholder="Bearer Token — leave blank to keep current" type="password" />
        <textarea class="textarea" name="credentials" placeholder="Credentials JSON (e.g. Google service account) — leave blank to keep current"></textarea>
        <input class="input" name="timeout_ms" type="number" value="30000" placeholder="Timeout (ms)" />
        <input class="input" name="retry_attempts" type="number" value="2" placeholder="Retry attempts" />
        <textarea class="textarea" name="custom_headers" placeholder='Custom headers JSON, e.g. {"X-Org-Id":"123"}'></textarea>
        <div style="grid-column:1/-1;display:flex;gap:1rem;align-items:center;flex-wrap:wrap;">
          <button class="btn btn-primary" type="submit">Save ${AUDIO_PROVIDER_LABELS[providerName] || providerName} Settings</button>
          <span class="subtle" data-audio-key-status="${providerName}"></span>
          <span class="subtle" data-audio-token-status="${providerName}"></span>
          <span class="subtle" data-audio-creds-status="${providerName}"></span>
        </div>
      </form>`;
  }

  const audioFormsContainer = document.querySelector('[data-audio-provider-forms]');
  if (audioFormsContainer) {
    audioFormsContainer.innerHTML = Object.keys(AUDIO_PROVIDER_LABELS).map(audioProviderFormMarkup).join('');
    audioFormsContainer.querySelectorAll('[data-audio-provider-form]').forEach((form) => {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const providerName = form.dataset.audioProviderForm;
        const payload = Object.fromEntries(new FormData(form).entries());
        payload.provider_name = providerName;
        payload.is_active = form.querySelector('input[name="is_active"]').checked;
        if (payload.custom_headers) {
          try { payload.custom_headers = JSON.parse(payload.custom_headers); } catch { return toast('Custom headers must be valid JSON.', 'error'); }
        } else {
          delete payload.custom_headers;
        }
        if (!payload.api_key) delete payload.api_key;
        if (!payload.bearer_token) delete payload.bearer_token;
        if (!payload.credentials) delete payload.credentials;
        try {
          await invokeFunction('save-audio-api-settings', payload);
          toast(`${AUDIO_PROVIDER_LABELS[providerName]} settings saved.`);
          loadAudioApiSettings();
        } catch (error) {
          toast(error.message, 'error');
        }
      });
    });
  }

  async function loadAudioApiSettings() {
    try {
      const { data, error } = await supabase.functions.invoke('save-audio-api-settings', { method: 'GET' });
      if (error) throw error;
      (data?.settings || []).forEach((settings) => {
        const form = audioFormsContainer?.querySelector(`[data-audio-provider-form="${settings.provider_name}"]`);
        if (!form) return;
        form.api_url.value = settings.api_url || '';
        form.timeout_ms.value = settings.timeout_ms || 30000;
        form.retry_attempts.value = settings.retry_attempts || 2;
        form.custom_headers.value = settings.custom_headers ? JSON.stringify(settings.custom_headers) : '';
        form.querySelector('input[name="is_active"]').checked = Boolean(settings.is_active);
        document.querySelector(`[data-audio-key-status="${settings.provider_name}"]`).textContent = `API Key: ${settings.api_key_status || 'Not set'}`;
        document.querySelector(`[data-audio-token-status="${settings.provider_name}"]`).textContent = `Bearer Token: ${settings.bearer_token_status || 'Not set'}`;
        document.querySelector(`[data-audio-creds-status="${settings.provider_name}"]`).textContent = `Credentials: ${settings.credentials_status || 'Not set'}`;
      });
    } catch (error) {
      // Non-fatal: settings just haven't been configured yet.
    }
  }
  loadAudioApiSettings();

  loadAdminData();
});
