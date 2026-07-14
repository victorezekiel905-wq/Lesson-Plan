import { bootTheme, bindThemeToggle, toast, formatDate, formatCurrency, guardConfigured } from './ui.js';
import { supabase, ensureAuth, getProfile, getActiveSubscription } from './supabase-client.js';

bootTheme();
window.addEventListener('DOMContentLoaded', async () => {
  bindThemeToggle();
  guardConfigured();
  const user = await ensureAuth();
  if (!user || !supabase) return;

  try {
    const [profile, subscription, files, payments, notices, lessonCount, timetableCount, videoCount, videoQueueCount, videoDownloads, videoCooldown, audioCount, audioDownloads, audioCooldown, audioQuotaSetting] = await Promise.all([
      getProfile(user.id),
      getActiveSubscription(user.id),
      supabase.from('generated_files').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(6),
      supabase.from('payments').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(5),
      supabase.from('notifications').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(5),
      supabase.from('lesson_plans').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      supabase.from('timetable_projects').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      supabase.from('video_generations').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      supabase.from('video_generations').select('id', { count: 'exact', head: true }).eq('user_id', user.id).in('status', ['queued', 'initializing', 'generating', 'rendering', 'encoding']),
      supabase.from('video_download_history').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('downloaded_at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()),
      supabase.rpc('active_video_cooldown').catch(() => ({ data: null })),
      supabase.from('audio_generations').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
      supabase.from('audio_download_history').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('downloaded_at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()),
      supabase.rpc('active_audio_cooldown').catch(() => ({ data: null })),
      supabase.from('audio_generations').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('created_at', new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString())
    ]);

    document.querySelector('[data-user-greeting]').textContent = profile?.full_name ? `Welcome back, ${profile.full_name.split(' ')[0]}` : 'Welcome back';
    document.querySelector('[data-plan]').textContent = subscription?.plan_name || 'Free';
    document.querySelector('[data-expiry]').textContent = formatDate(subscription?.expires_at) || 'Free plan';
    document.querySelector('[data-credits]').textContent = profile?.free_credits_remaining ?? 6;
    document.querySelector('[data-lesson-count]').textContent = lessonCount.count || 0;
    document.querySelector('[data-timetable-count]').textContent = timetableCount.count || 0;
    document.querySelector('[data-video-count]').textContent = videoCount.count || 0;
    document.querySelector('[data-video-queue-count]').textContent = videoQueueCount.count || 0;
    document.querySelector('[data-video-downloads-count]').textContent = videoDownloads.count || 0;
    const activeCooldown = videoCooldown?.data;
    const cooldownActive = activeCooldown?.cooldown_end && new Date(activeCooldown.cooldown_end).getTime() > Date.now();
    document.querySelector('[data-video-cooldown-status]').textContent = cooldownActive ? `Until ${formatDate(activeCooldown.cooldown_end)}` : 'Available';

    document.querySelector('[data-audio-count]').textContent = audioCount.count || 0;
    document.querySelector('[data-audio-downloads-count]').textContent = audioDownloads.count || 0;
    document.querySelector('[data-audio-usage-summary]').textContent = audioQuotaSetting.count || 0;
    const activeAudioCooldown = audioCooldown?.data;
    const audioCooldownActive = activeAudioCooldown?.cooldown_end && new Date(activeAudioCooldown.cooldown_end).getTime() > Date.now();
    document.querySelector('[data-audio-cooldown-status]').textContent = audioCooldownActive ? `Until ${formatDate(activeAudioCooldown.cooldown_end)}` : 'Available';

    const filesWrap = document.querySelector('[data-files]');
    const filesWithLinks = await Promise.all((files.data || []).map(async (file) => {
      const signed = await supabase.storage.from(file.storage_bucket || 'exports').createSignedUrl(file.storage_path, 3600).catch(() => null);
      return { ...file, downloadUrl: signed?.data?.signedUrl || '#' };
    }));
    filesWrap.innerHTML = filesWithLinks.map((file) => `
      <div class="card">
        <div style="display:flex;justify-content:space-between;gap:1rem;align-items:flex-start;">
          <div>
            <strong>${file.title}</strong>
            <div class="subtle">${file.file_type.toUpperCase()} • ${formatDate(file.created_at)}</div>
          </div>
          <a class="btn btn-secondary" href="${file.downloadUrl}" target="_blank" rel="noopener">Download</a>
        </div>
      </div>`).join('') || '<div class="card subtle">No generated files yet.</div>';

    const paymentsWrap = document.querySelector('[data-payments]');
    paymentsWrap.innerHTML = (payments.data || []).map((payment) => `
      <tr>
        <td>${payment.reference}</td>
        <td>${payment.status}</td>
        <td>${formatCurrency(payment.amount, payment.currency || 'NGN')}</td>
        <td>${formatDate(payment.created_at)}</td>
      </tr>`).join('') || '<tr><td colspan="4">No payments yet.</td></tr>';

    const noticeWrap = document.querySelector('[data-notifications]');
    noticeWrap.innerHTML = (notices.data || []).map((item) => `
      <div class="card">
        <strong>${item.title}</strong>
        <p class="subtle">${item.message}</p>
      </div>`).join('') || '<div class="card subtle">No notifications yet.</div>';

    if (window.Chart) {
      const chart = new window.Chart(document.getElementById('usage-chart'), {
        type: 'doughnut',
        data: { labels: ['Lesson Plans', 'Timetables'], datasets: [{ data: [lessonCount.count || 0, timetableCount.count || 0], backgroundColor: ['#4f46e5', '#ec4899'] }] },
        options: { plugins: { legend: { labels: { color: getComputedStyle(document.documentElement).getPropertyValue('--text') } } } }
      });
      const monthlyRevenue = (payments.data || []).reduce((sum, item) => sum + Number(item.amount || 0), 0);
      new window.Chart(document.getElementById('revenue-chart'), {
        type: 'bar',
        data: { labels: ['Payments'], datasets: [{ label: 'Revenue', data: [monthlyRevenue], backgroundColor: '#7c3aed' }] },
        options: { scales: { y: { beginAtZero: true } } }
      });
    }
  } catch (error) {
    toast(error.message, 'error');
  }
});
