export function bootTheme() {
  const saved = localStorage.getItem('swiftcipher-theme');
  // Light is the default look for first-time visitors; only an explicit
  // saved "dark" preference should turn it on.
  if (saved === 'dark') document.documentElement.classList.add('dark');
}

export function bindThemeToggle() {
  const buttons = document.querySelectorAll('[data-theme-toggle]');
  if (!buttons.length) return;
  const refreshLabels = () => {
    const label = document.documentElement.classList.contains('dark') ? '☀️ Light' : '🌙 Dark';
    buttons.forEach((button) => { button.innerHTML = label; });
  };
  buttons.forEach((button) => {
    if (button.dataset.boundThemeToggle === 'true') return;
    button.dataset.boundThemeToggle = 'true';
    button.addEventListener('click', () => {
      document.documentElement.classList.toggle('dark');
      localStorage.setItem('swiftcipher-theme', document.documentElement.classList.contains('dark') ? 'dark' : 'light');
      refreshLabels();
    });
  });
  refreshLabels();
}

export function toast(message, kind = 'info') {
  let area = document.querySelector('.toast-area');
  if (!area) {
    area = document.createElement('div');
    area.className = 'toast-area';
    document.body.appendChild(area);
  }
  const toastEl = document.createElement('div');
  toastEl.className = `toast glass ${kind}`;
  toastEl.textContent = message;
  area.appendChild(toastEl);
  setTimeout(() => toastEl.remove(), 4200);
}

export function formatCurrency(amount, currency = 'NGN') {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency }).format(amount || 0);
}

export function formatDate(dateString) {
  if (!dateString) return '—';
  return new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium' }).format(new Date(dateString));
}

export function revealOnScroll() {
  const nodes = document.querySelectorAll('.reveal');
  if (!nodes.length) return;
  if (!('IntersectionObserver' in window)) {
    nodes.forEach((node) => node.classList.add('visible'));
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12 });

  const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
  nodes.forEach((node) => {
    // Anything already on-screen at load (e.g. the hero) must never depend on
    // observer callback timing/thresholds — mark it visible immediately.
    const rect = node.getBoundingClientRect();
    if (rect.top < viewportHeight && rect.bottom > 0) {
      node.classList.add('visible');
      return;
    }
    observer.observe(node);
  });
}

export function modal(id, openState) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.toggle('open', openState);
}

export function guardConfigured() {
  const config = window.SWIFTCIPHER_CONFIG || {};
  const mounted = document.querySelector('[data-config-warning]');
  if (!mounted) return true;
  const configured = Boolean(config.SUPABASE_URL && config.SUPABASE_ANON_KEY);
  mounted.classList.toggle('hidden', configured);
  return configured;
}

function widgetItem({ href, emoji, title, detail, external = false }) {
  return `
    <a class="floating-contact-item" href="${href}" ${external ? 'target="_blank" rel="noopener noreferrer"' : ''}>
      <span class="floating-contact-icon" aria-hidden="true">${emoji}</span>
      <span>
        <strong>${title}</strong>
        <small>${detail}</small>
      </span>
    </a>`;
}

export function createFloatingContactWidget() {
  if (document.body?.dataset.disableFloatingContact === 'true') return;
  if (document.querySelector('[data-floating-contact-widget]')) return;

  const config = window.SWIFTCIPHER_CONFIG || {};
  const facebookUrl = config.SOCIAL_FACEBOOK_URL || 'https://facebook.com';
  const instagramUrl = config.SOCIAL_INSTAGRAM_URL || 'https://instagram.com';
  const tiktokUrl = config.SOCIAL_TIKTOK_URL || 'https://tiktok.com';

  const widget = document.createElement('div');
  widget.className = 'floating-contact-widget';
  widget.dataset.floatingContactWidget = 'true';
  widget.innerHTML = `
    <button type="button" class="floating-contact-toggle glass" aria-expanded="false" aria-controls="floating-contact-panel">
      <span class="floating-contact-toggle-ring" aria-hidden="true"></span>
      <span class="floating-contact-toggle-icon floating-contact-icon-closed" aria-hidden="true">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5z"/></svg>
      </span>
      <span class="floating-contact-toggle-icon floating-contact-icon-open" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </span>
      <span class="floating-contact-toggle-label">Contact</span>
    </button>
    <div class="floating-contact-panel glass" id="floating-contact-panel" hidden>
      <div class="floating-contact-header">
        <div>
          <strong>Need help fast?</strong>
          <p>Reach SwiftCipher in the way that works best for your school.</p>
        </div>
        <button type="button" class="floating-contact-close" aria-label="Close contact panel">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </div>
      <div class="floating-contact-items">
        ${widgetItem({ href: 'mailto:admin@swiftcipher.org', emoji: '📘', title: 'admin@swiftcipher.org', detail: 'Email' })}
        ${widgetItem({ href: 'mailto:info@swiftcipher.org', emoji: '✏️', title: 'info@swiftcipher.org', detail: 'Email' })}
        ${widgetItem({ href: 'tel:08166470416', emoji: '🍎', title: 'Phone', detail: '0816 647 0416' })}
        ${widgetItem({ href: facebookUrl, emoji: '🎒', title: 'Facebook', detail: 'Follow our updates', external: true })}
        ${widgetItem({ href: instagramUrl, emoji: '🖍️', title: 'Instagram', detail: 'See classroom-ready ideas', external: true })}
        ${widgetItem({ href: tiktokUrl, emoji: '📚', title: 'TikTok', detail: 'Short teaching tips', external: true })}
      </div>
    </div>`;

  document.body.appendChild(widget);
  const toggle = widget.querySelector('.floating-contact-toggle');
  const panel = widget.querySelector('.floating-contact-panel');

  const setOpen = (open) => {
    toggle?.setAttribute('aria-expanded', String(open));
    panel.hidden = !open;
    widget.classList.toggle('open', open);
  };

  toggle?.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') === 'true';
    setOpen(!open);
  });

  widget.querySelector('.floating-contact-close')?.addEventListener('click', () => setOpen(false));

  document.addEventListener('click', (event) => {
    if (!widget.contains(event.target)) setOpen(false);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setOpen(false);
  });
}
