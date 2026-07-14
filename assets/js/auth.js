import { bootTheme, bindThemeToggle, toast, guardConfigured, createFloatingContactWidget } from './ui.js';
import { supabase, getSession, appRoute } from './supabase-client.js';

const SERVICE_UNAVAILABLE_MESSAGE = 'SwiftCipher is still being set up. Please try again shortly or contact support.';

bootTheme();
window.addEventListener('DOMContentLoaded', async () => {
  bindThemeToggle();
  guardConfigured();
  createFloatingContactWidget();

  const tabs = document.querySelectorAll('[data-auth-tab]');
  const panels = document.querySelectorAll('[data-auth-panel]');
  tabs.forEach((tab) => tab.addEventListener('click', () => {
    tabs.forEach((btn) => btn.classList.remove('active'));
    tab.classList.add('active');
    panels.forEach((panel) => panel.classList.toggle('hidden', panel.dataset.authPanel !== tab.dataset.authTab));
  }));

  const session = await getSession().catch(() => ({ user: null }));
  if (session.user) location.href = appRoute('dashboard.html');

  document.getElementById('register-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!supabase) return toast(SERVICE_UNAVAILABLE_MESSAGE, 'error');
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    const { error } = await supabase.auth.signUp({
      email: payload.email,
      password: payload.password,
      options: {
        emailRedirectTo: appRoute('auth.html'),
        data: { full_name: payload.full_name, school_name: payload.school_name }
      }
    });
    if (error) return toast(error.message, 'error');
    toast('Registration successful. Check your inbox for email verification.');
    event.currentTarget.reset();
  });

  document.getElementById('login-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!supabase) return toast(SERVICE_UNAVAILABLE_MESSAGE, 'error');
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    const { error } = await supabase.auth.signInWithPassword({ email: payload.email, password: payload.password });
    if (error) return toast(error.message, 'error');
    location.href = appRoute('dashboard.html');
  });

  document.getElementById('forgot-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!supabase) return toast(SERVICE_UNAVAILABLE_MESSAGE, 'error');
    const email = new FormData(event.currentTarget).get('email');
    const { error } = await supabase.auth.resetPasswordForEmail(String(email), { redirectTo: `${appRoute('auth.html')}#reset` });
    if (error) return toast(error.message, 'error');
    toast('Password reset link sent.');
  });

  document.getElementById('google-signin')?.addEventListener('click', async () => {
    if (!supabase) return toast(SERVICE_UNAVAILABLE_MESSAGE, 'error');
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: appRoute('dashboard.html') } });
    if (error) toast(error.message, 'error');
  });

  if (location.hash === '#reset') document.querySelector('[data-auth-tab="reset"]')?.click();

  document.getElementById('reset-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!supabase) return toast(SERVICE_UNAVAILABLE_MESSAGE, 'error');
    const password = new FormData(event.currentTarget).get('password');
    const { error } = await supabase.auth.updateUser({ password: String(password) });
    if (error) return toast(error.message, 'error');
    toast('Password updated. You can sign in now.');
    document.querySelector('[data-auth-tab="login"]')?.click();
  });
});
