import { bootTheme, bindThemeToggle, toast, formatCurrency, guardConfigured } from './ui.js';
import { ensureAuth, invokeFunction } from './supabase-client.js';
import { pricingPlans } from './templates.js';

bootTheme();
window.addEventListener('DOMContentLoaded', async () => {
  bindThemeToggle();
  guardConfigured();
  const user = await ensureAuth();
  if (!user) return;

  const container = document.querySelector('[data-pricing-list]');
  container.innerHTML = pricingPlans.map((plan) => `
    <div class="panel glass pricing-card ${plan.badge ? 'popular' : ''}">
      ${plan.badge ? `<div class="badge">${plan.badge}</div>` : ''}
      <h3>${plan.name}</h3>
      <div class="metric-number">${formatCurrency(plan.price, plan.currency)}</div>
      <div class="subtle">per ${plan.interval}</div>
      <p class="subtle">${plan.description}</p>
      <ul>${plan.features.map((feature) => `<li>${feature}</li>`).join('')}</ul>
      <button class="btn btn-primary" data-pay="${plan.id}">Upgrade</button>
    </div>`).join('');

  document.querySelectorAll('[data-pay]').forEach((button) => button.addEventListener('click', async () => {
    try {
      const result = await invokeFunction('initiate-checkout', { planId: button.dataset.pay });
      if (result?.payment_link) {
        window.location.href = result.payment_link;
      } else {
        toast('Payment link was not returned.', 'error');
      }
    } catch (error) {
      toast(error.message, 'error');
    }
  }));
});
