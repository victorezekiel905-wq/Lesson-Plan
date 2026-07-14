import { bootTheme, bindThemeToggle, guardConfigured, revealOnScroll, createFloatingContactWidget } from './ui.js';
import { getSession, getProfile, signOut, supabase } from './supabase-client.js';

bootTheme();
window.addEventListener('DOMContentLoaded', async () => {
  bindThemeToggle();
  guardConfigured();
  revealOnScroll();
  createFloatingContactWidget();

  document.querySelectorAll('[data-signout]').forEach((button) => button.addEventListener('click', signOut));

  const authLinks = document.querySelectorAll('[data-auth-link]');
  const dashboardLinks = document.querySelectorAll('[data-dashboard-link]');
  const session = await getSession().catch(() => ({ user: null }));
  const user = session.user;
  authLinks.forEach((link) => link.classList.toggle('hidden', Boolean(user)));
  dashboardLinks.forEach((link) => link.classList.toggle('hidden', !user));

  if (user) {
    const profile = await getProfile(user.id).catch(() => null);
    document.querySelectorAll('[data-user-name]').forEach((node) => {
      node.textContent = profile?.full_name || user.user_metadata?.full_name || user.email;
    });
    document.querySelectorAll('[data-user-email]').forEach((node) => node.textContent = user.email || '');
    document.querySelectorAll('[data-admin-link]').forEach((node) => {
      node.classList.toggle('hidden', !(profile?.role === 'ROLE_SUPER_ADMIN'));
    });
  }

  if (supabase) {
    supabase.auth.onAuthStateChange((_event, authSession) => {
      if (authSession?.user) {
        document.querySelectorAll('[data-user-email]').forEach((node) => node.textContent = authSession.user.email || '');
      }
    });
  }
});
