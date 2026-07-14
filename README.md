# SwiftCipher

SwiftCipher is a production-oriented static SaaS for two focused education workflows:

1. AI Lesson Plan Generator
2. AI School Timetable Generator

## Architecture

- **Frontend:** plain static HTML, CSS, JavaScript
- **Hosting:** cPanel File Manager upload to `public_html`
- **Backend:** Supabase only
  - PostgreSQL
  - Auth
  - Storage
  - Edge Functions
- **Payments:** Flutterwave via Edge Functions
- **AI providers:** OpenAI, Gemini, Claude via Edge Functions

## No custom server runtime

This project deliberately avoids:

- Express.js
- Fastify
- Next.js API routes
- SSR
- Node process management on cPanel
- PM2
- Docker

## Frontend configuration

Copy `assets/js/config.example.js` to `assets/js/config.js` and set:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `FLUTTERWAVE_PUBLIC_KEY`
- `SITE_URL`
- `DEFAULT_AI_PROVIDER`

These are safe browser values. Secret keys never belong in frontend files.

## Key folders

- `assets/` → static CSS, JS, images, logo, favicon
- `app/` → dashboard, auth, generators, admin, payment callback
- `supabase/schema.sql` → tables, indexes, RLS, storage, triggers, functions
- `supabase/functions/` → Edge Functions
- `docs/` → deployment and setup guides

## Free-plan gating

Free users receive:

- 3 lesson plans
- 3 timetables

The limit is enforced in three layers:

- frontend checks
- database trigger checks
- Edge Function checks

## Template handling

- **DOCX templates:** preserved with merge-tag rendering using Docxtemplater
- **PDF templates:** preserved using named PDF form fields or coordinate mappings from `uploaded_templates.mapping_json`

## Super Admin

The email `ekwuemevictor39@gmail.com` is auto-promoted to `ROLE_SUPER_ADMIN` by the signup/profile sync trigger.
