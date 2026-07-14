const swiftCipherCurrentScript = document.currentScript?.src || new URL('assets/js/config.js', window.location.href).href;
const swiftCipherSiteUrl = new URL('../../', swiftCipherCurrentScript).href;

window.SWIFTCIPHER_CONFIG = {
  SUPABASE_URL: 'https://oglowopanyiqqqhfhldo.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_Zmz2cIsD9gLJwz1A2wr3cA_KDfXp25e',
  FLUTTERWAVE_PUBLIC_KEY: '',
  SITE_URL: swiftCipherSiteUrl.replace(/\/$/, ''),
  DEFAULT_AI_PROVIDER: 'openai',
  SOCIAL_FACEBOOK_URL: 'https://facebook.com',
  SOCIAL_INSTAGRAM_URL: 'https://instagram.com',
  SOCIAL_TIKTOK_URL: 'https://tiktok.com'
};
