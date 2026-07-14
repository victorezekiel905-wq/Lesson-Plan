import { bootTheme, bindThemeToggle, toast } from './ui.js';
import { invokeFunction } from './supabase-client.js';

bootTheme();
window.addEventListener('DOMContentLoaded', async () => {
  bindThemeToggle();
  const params = new URLSearchParams(window.location.search);
  const reference = params.get('reference');
  const statusNode = document.querySelector('[data-payment-status]');
  if (!reference) {
    statusNode.textContent = 'Payment reference missing.';
    return;
  }
  try {
    const transactionId = params.get('transaction_id');
    const result = await invokeFunction('verify-payment', { reference, transactionId });
    statusNode.textContent = 'Payment verified successfully. Your subscription is active.';
    document.querySelector('[data-payment-copy]').textContent = `Reference: ${reference}`;
    toast('Subscription activated.');
  } catch (error) {
    statusNode.textContent = 'Payment verification could not be confirmed automatically.';
    document.querySelector('[data-payment-copy]').textContent = error.message;
  }
});
