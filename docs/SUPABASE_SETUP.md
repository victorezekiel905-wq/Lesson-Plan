# Supabase setup guide

## 1. Create a Supabase project

Create a new project and keep these values ready:

- Project URL
- Anon key
- Service role key

## 2. Run SQL

Open the SQL editor and run:

- `supabase/schema.sql`

This creates:

- required tables
- indexes
- RLS policies
- triggers
- helper RPC functions
- storage buckets and storage policies

## 3. Configure Auth

In Supabase Auth settings:

- enable email/password login
- configure email verification
- configure reset password redirect to `/app/auth.html#reset`
- optionally enable Google provider

## 4. Configure Storage

Buckets are created in SQL:

- `avatars`
- `templates`
- `exports`

## 5. Set Edge Function secrets

Set every value from `.env.example` in Supabase:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `OPENAI_API_KEY`
- `GEMINI_API_KEY`
- `ANTHROPIC_API_KEY`
- `FLW_SECRET_KEY`
- `FLW_WEBHOOK_HASH`
- `RESEND_API_KEY`
- `FROM_EMAIL`
- `ADMIN_CONTACT_EMAIL`
- `SITE_URL`
- `CRON_SECRET`
- `VIDEO_API_ENCRYPTION_KEY` — symmetric key used to encrypt the AI video
  provider's API key/bearer token before they are stored in
  `video_api_settings`. Generate a long random value and keep it only as
  an Edge Function secret; it is never written to the database or sent
  to the browser. The video provider's own API key/bearer token are
  entered separately, later, through the Super Admin → AI Video
  Generation → Provider Settings form (never as an env var), since they
  must be encrypted at write time by `save-video-api-settings`.
- `AUDIO_API_ENCRYPTION_KEY` — symmetric key used to encrypt all three
  Text-to-Audio providers' (Amazon Polly, ElevenLabs, Google Cloud TTS)
  API keys/bearer tokens/credentials before they are stored in
  `audio_api_settings`. Generate a long random value and keep it only as
  an Edge Function secret; it is never written to the database or sent
  to the browser. Each provider's own credentials are entered
  separately, later, through the Super Admin → AI Text-to-Audio →
  Provider Settings forms (never as an env var), since they must be
  encrypted at write time by `save-audio-api-settings`.

## 6. Deploy Edge Functions

From your local machine:

```bash
supabase functions deploy ai-generate-lesson-plan
supabase functions deploy ai-generate-timetable
supabase functions deploy initiate-checkout
supabase functions deploy verify-payment
supabase functions deploy flutterwave-webhook
supabase functions deploy subscription-maintenance
supabase functions deploy export-document
supabase functions deploy contact-form
supabase functions deploy admin-manage-user
supabase functions deploy submit-video-generation
supabase functions deploy check-video-status
supabase functions deploy save-video-api-settings
supabase functions deploy video-cleanup-stuck-jobs
supabase functions deploy extract-document-text
supabase functions deploy submit-audio-generation
supabase functions deploy check-audio-status
supabase functions deploy save-audio-api-settings
```

## 7. Configure Flutterwave

Set:

- redirect URL → `https://your-domain/app/payment-callback.html`
- webhook URL → `https://your-project-ref.functions.supabase.co/flutterwave-webhook`

## 8. Schedule subscription maintenance

Use Supabase scheduled execution or an external scheduler to call:

- `subscription-maintenance`

Send header:

- `x-cron-secret: <CRON_SECRET>`

Run once daily.

## 9. (Optional) Schedule video stuck-job cleanup

AI Video Generation does not require a scheduled job for correctness —
the one-free-video rule and cooldown expiry are both checked live at
generation-attempt time. Optionally, to auto-fail jobs the provider never
finished reporting on, schedule:

- `video-cleanup-stuck-jobs`

Send header:

- `x-cron-secret: <CRON_SECRET>`

Recommended: run once every hour. Add it to the same Supabase Cron
schedule (or external scheduler) you already use for
`subscription-maintenance`.

## 10. Configure the video provider

After deploying, sign in as the Super Admin and open **Admin → AI Video
Generation → Provider Settings** to enter the video API URL, API key,
bearer token, default model, resolution and duration limits. These are
encrypted server-side before being stored — there is nothing to add to
Supabase secrets for the provider's own key, only `VIDEO_API_ENCRYPTION_KEY`
(step 5) which protects them at rest.

## 11. Configure the Text-to-Audio providers

AI Text-to-Audio does not require a scheduled job — the one-free-audio
rule and cooldown expiry are both checked live at generation-attempt
time, and all three providers (Amazon Polly, ElevenLabs, Google Cloud
TTS) respond synchronously with audio bytes, so jobs resolve inline.

After deploying, sign in as the Super Admin and open **Admin → AI
Text-to-Audio → Provider Settings** to configure any of the three
providers (you can enable one, several, or all three): API URL, API
key/bearer token/credentials, custom headers, timeout and retries, and
set one active per provider row. These are encrypted server-side before
being stored — there is nothing to add to Supabase secrets for the
providers' own keys, only `AUDIO_API_ENCRYPTION_KEY` (step 5) which
protects them at rest.

Then open **Admin → AI Text-to-Audio → Manage Voices** to add/edit the
voice catalogue (provider, voice ID, gender, accent, label, sample URL)
that populates the user-facing voice picker. A small starter catalogue
is seeded by `schema.sql` so the picker is never empty, but voice IDs
must match real IDs supported by whichever provider you activate.
