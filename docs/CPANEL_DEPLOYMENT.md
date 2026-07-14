# cPanel deployment guide

## Frontend deployment

1. Open cPanel File Manager
2. Go to `public_html`
3. Upload the contents of this project root directly into `public_html`
4. Ensure `.htaccess` is included
5. Edit `assets/js/config.js` with your live Supabase public values

Nothing else needs to run on cPanel.

## Edge Function deployment

Deploy the Supabase Edge Functions separately through the Supabase CLI or dashboard.

## Final checks

- register a test user
- verify email confirmation
- generate a free lesson plan
- generate a free timetable
- test Flutterwave checkout
- verify payment callback
- confirm subscription row activation
- export PDF and DOCX
- upload a DOCX template and test export
