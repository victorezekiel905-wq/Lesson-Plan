import { bootTheme, bindThemeToggle, toast, guardConfigured, formatDate } from './ui.js';
import { supabase, ensureAuth, getProfile } from './supabase-client.js';

bootTheme();
window.addEventListener('DOMContentLoaded', async () => {
  bindThemeToggle();
  guardConfigured();
  const user = await ensureAuth();
  if (!user || !supabase) return;
  const profile = await getProfile(user.id).catch(() => null);
  if (profile) {
    document.getElementById('full-name').value = profile.full_name || '';
    document.getElementById('school-name').value = profile.school_name || '';
    document.getElementById('phone-number').value = profile.phone_number || '';
  }

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

  async function loadVideoUsage() {
    const [{ data: videos, error }, { count: totalDownloads }] = await Promise.all([
      supabase.from('video_generations').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(15),
      supabase.from('video_download_history').select('id', { count: 'exact', head: true }).eq('user_id', user.id)
    ]);
    if (error) return toast(error.message, 'error');
    document.querySelector('[data-video-usage-summary]').textContent = `${videos.length} recent generations • ${totalDownloads || 0} total downloads`;
    document.querySelector('[data-video-history-table]').innerHTML = (videos || []).map((item) => `
      <tr>
        <td>${escapeHtml((item.prompt || '').slice(0, 40))}${item.prompt?.length > 40 ? '…' : ''}</td>
        <td>${item.status}</td>
        <td>${formatDate(item.created_at)}</td>
        <td data-download-count="${item.id}">—</td>
        <td><button class="btn btn-danger" data-delete-video-settings="${item.id}">Delete</button></td>
      </tr>`).join('') || '<tr><td colspan="5">No videos generated yet.</td></tr>';

    for (const item of videos || []) {
      const { count } = await supabase.from('video_download_history').select('id', { count: 'exact', head: true }).eq('video_generation_id', item.id);
      const cell = document.querySelector(`[data-download-count="${item.id}"]`);
      if (cell) cell.textContent = count || 0;
    }

    document.querySelectorAll('[data-delete-video-settings]').forEach((button) => button.addEventListener('click', async () => {
      const { error: deleteError } = await supabase.from('video_generations').delete().eq('id', button.dataset.deleteVideoSettings);
      if (deleteError) return toast(deleteError.message, 'error');
      toast('Video deleted.');
      loadVideoUsage();
    }));
  }
  loadVideoUsage();

  async function loadAudioUsage() {
    const [{ data: audios, error }, { count: totalDownloads }] = await Promise.all([
      supabase.from('audio_generations').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(15),
      supabase.from('audio_download_history').select('id', { count: 'exact', head: true }).eq('user_id', user.id)
    ]);
    if (error) return toast(error.message, 'error');
    document.querySelector('[data-audio-usage-summary]').textContent = `${audios.length} recent generations • ${totalDownloads || 0} total downloads`;
    document.querySelector('[data-audio-history-table]').innerHTML = (audios || []).map((item) => `
      <tr>
        <td>${escapeHtml((item.source_text || '').slice(0, 40))}${item.source_text?.length > 40 ? '…' : ''}</td>
        <td>${item.status}</td>
        <td>${formatDate(item.created_at)}</td>
        <td data-audio-download-count="${item.id}">—</td>
        <td><button class="btn btn-danger" data-delete-audio-settings="${item.id}">Delete</button></td>
      </tr>`).join('') || '<tr><td colspan="5">No audio generated yet.</td></tr>';

    for (const item of audios || []) {
      const { count } = await supabase.from('audio_download_history').select('id', { count: 'exact', head: true }).eq('audio_generation_id', item.id);
      const cell = document.querySelector(`[data-audio-download-count="${item.id}"]`);
      if (cell) cell.textContent = count || 0;
    }

    document.querySelectorAll('[data-delete-audio-settings]').forEach((button) => button.addEventListener('click', async () => {
      const { error: deleteError } = await supabase.from('audio_generations').delete().eq('id', button.dataset.deleteAudioSettings);
      if (deleteError) return toast(deleteError.message, 'error');
      toast('Audio deleted.');
      loadAudioUsage();
    }));
  }
  loadAudioUsage();

  document.getElementById('profile-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget).entries());
    const { error } = await supabase.from('profiles').update({
      full_name: form.full_name,
      school_name: form.school_name,
      phone_number: form.phone_number
    }).eq('id', user.id);
    if (error) return toast(error.message, 'error');
    toast('Profile updated.');
  });

  document.getElementById('avatar-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const file = document.getElementById('avatar-file').files[0];
    if (!file) return toast('Select an image first.', 'error');
    if (!file.type.startsWith('image/')) return toast('Only images are allowed.', 'error');
    const path = `${user.id}/avatar-${Date.now()}-${file.name}`;
    const { error: uploadError } = await supabase.storage.from('avatars').upload(path, file, { upsert: true });
    if (uploadError) return toast(uploadError.message, 'error');
    const { data } = supabase.storage.from('avatars').getPublicUrl(path);
    const { error } = await supabase.from('profiles').update({ avatar_url: data.publicUrl }).eq('id', user.id);
    if (error) return toast(error.message, 'error');
    toast('Profile picture updated.');
  });

  document.getElementById('password-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get('password');
    const { error } = await supabase.auth.updateUser({ password: String(password) });
    if (error) return toast(error.message, 'error');
    toast('Password changed successfully.');
  });
});
