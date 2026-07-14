# Edge Functions included

- `ai-generate-lesson-plan`
  - authenticates the user
  - checks rate limits
  - calls selected AI provider
  - saves the plan to `lesson_plans`
  - logs usage
  - stores a markdown artifact

- `ai-generate-timetable`
  - authenticates the user
  - checks rate limits
  - calls selected AI provider or fallback scheduler
  - saves the project to `timetable_projects`
  - logs usage
  - stores a JSON artifact

- `initiate-checkout`
  - creates pending payment rows
  - requests Flutterwave checkout links

- `verify-payment`
  - verifies user-returned payments
  - activates subscriptions
  - sends email receipt if configured

- `flutterwave-webhook`
  - receives trusted payment notifications
  - updates payment records
  - activates subscriptions server-side

- `subscription-maintenance`
  - expires overdue subscriptions
  - sends renewal reminders through notifications

- `export-document`
  - creates DOCX, PDF, print HTML, Excel and CSV outputs
  - supports DOCX and PDF templates

- `contact-form`
  - validates landing-page contact submissions
  - sends them to the configured inbox using Resend

- `admin-manage-user`
  - suspends/reactivates users
  - grants premium access
  - resets usage
  - pauses/resumes subscriptions
  - resets a user's video free-generation flag (`reset_video_free`)
  - resets a user's active video cooldown (`reset_video_cooldown`)
  - resets a user's audio free-generation flag (`reset_audio_free`)
  - resets a user's active audio cooldown (`reset_audio_cooldown`)

## AI Video Generation module

- `submit-video-generation`
  - authenticates the user
  - checks eligibility (active subscription, one-time free video, active
    cooldown, plan quota) **before** ever calling the external video API
  - decrypts the provider API key/bearer token in-memory only
  - submits the job to the configured external provider
  - stores the job in `video_generations` with status `queued`
  - returns immediately so the frontend can poll/subscribe

- `check-video-status`
  - authenticates the user, checks ownership of the generation row
  - throttles itself to the admin-configured polling interval
  - queries the external provider for job status
  - writes the result back to `video_generations` (frontend also listens
    via Supabase Realtime on this table, same pattern as
    `timetable_link_submissions`)
  - mirrors completed videos into the private `videos` Storage bucket and
    serves them via short-lived signed URLs
  - sends "Generation Complete" / "Cooldown Notification" style
    notifications + emails

- `save-video-api-settings`
  - Super Admin only
  - `GET`: returns current provider settings with the API key/bearer
    token masked — the decrypted value is never sent to the browser
  - `POST`: encrypts and stores any newly-provided API key/bearer token
    using the `VIDEO_API_ENCRYPTION_KEY` secret; blank fields leave the
    existing stored secret untouched

- `video-cleanup-stuck-jobs` (optional, scheduled)
  - protected by the same `x-cron-secret` header as
    `subscription-maintenance`
  - marks jobs that haven't received a provider status update in over an
    hour as `failed`, so they don't hang forever in a user's queue
  - not required for correctness: free-generation and cooldown rules are
    both checked live at generation-attempt time

## AI Text-to-Audio (Document-to-Speech) module

- `extract-document-text`
  - authenticates the user
  - accepts an uploaded .doc/.docx/.pdf/.rtf/.txt/.odt file
  - extracts plain text **server-side** — a client-parsed text payload is
    never trusted
  - stores the original file in the private `audio-documents` Storage
    bucket under a per-user, signed-URL-only path
  - returns the extracted text for an editable preview before generation

- `submit-audio-generation`
  - authenticates the user
  - checks eligibility (active site-wide subscription — the SAME
    `subscriptions` table used by lesson plans/timetables/video, one-time
    free audio generation, active cooldown, plan quota, plan
    max-characters limit) **before** ever calling any of the three paid
    TTS providers
  - resolves the provider from the selected voice via the admin-managed
    `audio_voices` catalogue
  - decrypts that provider's API key/bearer token/credentials in-memory
    only
  - calls the resolved provider's adapter (`_shared/tts-providers.ts`)
  - stores the job in `audio_generations`, moving through
    `queued` → `generating` → `completed`/`failed` — most providers
    resolve inline since they respond synchronously with audio bytes
  - mirrors the generated audio into the private `audio` Storage bucket
  - sends "Generation Complete"/"Generation Failed" notifications + email

- `check-audio-status`
  - authenticates the user, checks ownership of the generation row
  - reads back the (usually already-resolved) row — kept as a real Edge
    Function, and the frontend still polls + subscribes via Realtime
    through it, so a future genuinely-async provider can be added with no
    frontend contract change

- `save-audio-api-settings`
  - Super Admin only, provider-keyed (one row per provider: Amazon Polly,
    ElevenLabs, Google Cloud TTS)
  - `GET`: returns all three providers' settings with API
    key/bearer-token/credentials masked — decrypted values are never sent
    to the browser
  - `POST`: encrypts and stores any newly-provided secret using the
    `AUDIO_API_ENCRYPTION_KEY` secret; blank fields leave the existing
    stored secret untouched; admin can activate one, several, or all
    three providers independently
