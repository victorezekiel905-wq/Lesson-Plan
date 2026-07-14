-- SwiftCipher Supabase schema
create extension if not exists pgcrypto;

create type public.profile_role as enum ('ROLE_USER', 'ROLE_SUPER_ADMIN');
create type public.account_status as enum ('active', 'suspended', 'cancelled');
create type public.subscription_plan as enum ('free', 'starter_monthly', 'professional_quarterly', 'business_semi_annual', 'enterprise_annual');
create type public.subscription_status as enum ('trial', 'active', 'expired', 'suspended', 'cancelled');
create type public.generated_entity_type as enum ('lesson_plan', 'timetable');
create type public.file_kind as enum ('docx', 'pdf', 'xlsx', 'csv', 'print', 'template');
create type public.payment_status as enum ('pending', 'successful', 'failed', 'cancelled', 'refunded');
create type public.payment_provider as enum ('flutterwave');
create type public.ai_provider as enum ('openai', 'gemini', 'claude');
create type public.ai_request_type as enum ('lesson_plan', 'timetable', 'export', 'contact', 'admin');

create or replace function public.is_super_admin(check_user uuid default auth.uid())
returns boolean
language sql
stable
as $$
  select exists (
    select 1 from public.profiles
    where id = check_user and role = 'ROLE_SUPER_ADMIN'
  );
$$;

create or replace function public.current_timestamp_utc()
returns timestamptz
language sql
stable
as $$
  select timezone('utc', now());
$$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique,
  full_name text,
  school_name text,
  phone_number text,
  avatar_url text,
  role public.profile_role not null default 'ROLE_USER',
  account_status public.account_status not null default 'active',
  free_lesson_plan_balance integer not null default 3 check (free_lesson_plan_balance >= 0),
  free_timetable_balance integer not null default 3 check (free_timetable_balance >= 0),
  free_credits_remaining integer not null default 6 check (free_credits_remaining >= 0),
  created_at timestamptz not null default public.current_timestamp_utc(),
  updated_at timestamptz not null default public.current_timestamp_utc()
);

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  plan_name public.subscription_plan not null default 'free',
  status public.subscription_status not null default 'trial',
  starts_at timestamptz not null default public.current_timestamp_utc(),
  expires_at timestamptz,
  amount_paid numeric(12,2) not null default 0,
  currency text not null default 'NGN',
  provider_reference text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default public.current_timestamp_utc(),
  updated_at timestamptz not null default public.current_timestamp_utc()
);
create index if not exists idx_subscriptions_user_status on public.subscriptions(user_id, status, expires_at desc);

create table if not exists public.lesson_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  subject text not null,
  topic text not null,
  class_name text not null,
  week text not null,
  term text not null,
  academic_session text not null,
  lesson_duration text not null,
  curriculum text not null,
  learning_objectives jsonb not null default '[]'::jsonb,
  previous_knowledge text,
  teaching_method text,
  instructional_materials text,
  curriculum_notes text,
  teacher_name text,
  school_name text,
  template_id uuid,
  ai_provider public.ai_provider not null default 'openai',
  generated_content_json jsonb not null default '{}'::jsonb,
  generated_content_markdown text,
  generation_tokens integer not null default 0,
  created_at timestamptz not null default public.current_timestamp_utc(),
  updated_at timestamptz not null default public.current_timestamp_utc()
);
create index if not exists idx_lesson_plans_user_created on public.lesson_plans(user_id, created_at desc);
create index if not exists idx_lesson_plans_curriculum on public.lesson_plans(curriculum);

create table if not exists public.timetable_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  school_name text not null,
  session_name text not null,
  term text not null,
  classes text[] not null,
  teachers text[] not null,
  subjects text[] not null,
  school_days text[] not null,
  periods text[] not null,
  break_time text,
  assembly_time text,
  closing_time text,
  ai_provider public.ai_provider not null default 'openai',
  share_token text,
  is_link_active boolean not null default false,
  expires_at timestamptz,
  generated_timetable_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default public.current_timestamp_utc(),
  updated_at timestamptz not null default public.current_timestamp_utc()
);
create index if not exists idx_timetable_projects_user_created on public.timetable_projects(user_id, created_at desc);
alter table public.timetable_projects add column if not exists share_token text;
alter table public.timetable_projects add column if not exists is_link_active boolean not null default false;
alter table public.timetable_projects add column if not exists expires_at timestamptz;
create unique index if not exists idx_timetable_projects_share_token on public.timetable_projects(share_token) where share_token is not null;

create table if not exists public.timetable_link_submissions (
  id uuid primary key default gen_random_uuid(),
  timetable_project_id uuid not null references public.timetable_projects(id) on delete cascade,
  teacher_name text not null,
  subjects jsonb not null default '[]'::jsonb,
  classes jsonb not null default '[]'::jsonb,
  availability jsonb not null default '{}'::jsonb,
  constraints_notes text,
  submission_status text not null default 'submitted',
  client_ip_hash text not null,
  submitted_at timestamptz not null default public.current_timestamp_utc(),
  updated_at timestamptz not null default public.current_timestamp_utc()
);
create index if not exists idx_timetable_link_submissions_project_submitted on public.timetable_link_submissions(timetable_project_id, submitted_at desc);
create index if not exists idx_timetable_link_submissions_ip_hash on public.timetable_link_submissions(client_ip_hash);

create table if not exists public.uploaded_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  file_name text not null,
  storage_path text not null,
  file_type public.file_kind not null,
  mapping_json jsonb,
  is_default boolean not null default false,
  created_at timestamptz not null default public.current_timestamp_utc(),
  updated_at timestamptz not null default public.current_timestamp_utc()
);
create index if not exists idx_uploaded_templates_user_created on public.uploaded_templates(user_id, created_at desc);

alter table public.lesson_plans
  add constraint fk_lesson_plans_template_id
  foreign key (template_id) references public.uploaded_templates(id) on delete set null;

create table if not exists public.generated_files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  entity_type public.generated_entity_type not null,
  entity_id uuid not null,
  title text not null,
  file_type public.file_kind not null,
  storage_path text not null,
  storage_bucket text not null default 'exports',
  created_at timestamptz not null default public.current_timestamp_utc()
);
create index if not exists idx_generated_files_user_created on public.generated_files(user_id, created_at desc);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  provider public.payment_provider not null default 'flutterwave',
  plan_name public.subscription_plan,
  reference text not null unique,
  transaction_id text,
  amount numeric(12,2) not null,
  currency text not null default 'NGN',
  status public.payment_status not null default 'pending',
  provider_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default public.current_timestamp_utc(),
  updated_at timestamptz not null default public.current_timestamp_utc()
);
create index if not exists idx_payments_user_created on public.payments(user_id, created_at desc);
create index if not exists idx_payments_reference on public.payments(reference);

create table if not exists public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  request_type public.ai_request_type not null,
  provider public.ai_provider,
  tokens_used integer not null default 0,
  model_name text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default public.current_timestamp_utc()
);
create index if not exists idx_ai_usage_user_created on public.ai_usage(user_id, created_at desc);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete cascade,
  title text not null,
  message text not null,
  is_global boolean not null default false,
  is_read boolean not null default false,
  created_at timestamptz not null default public.current_timestamp_utc()
);
create index if not exists idx_notifications_user_created on public.notifications(user_id, created_at desc);

create table if not exists public.settings (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  value jsonb not null default '{}'::jsonb,
  description text,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default public.current_timestamp_utc(),
  updated_at timestamptz not null default public.current_timestamp_utc()
);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = public.current_timestamp_utc();
  return new;
end;
$$;

create or replace function public.sync_profile_from_auth()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, school_name, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    coalesce(new.raw_user_meta_data ->> 'school_name', ''),
    case when lower(new.email) = 'ekwuemevictor39@gmail.com' then 'ROLE_SUPER_ADMIN'::public.profile_role else 'ROLE_USER'::public.profile_role end
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(nullif(excluded.full_name, ''), public.profiles.full_name),
        school_name = coalesce(nullif(excluded.school_name, ''), public.profiles.school_name),
        role = case when lower(excluded.email) = 'ekwuemevictor39@gmail.com' then 'ROLE_SUPER_ADMIN'::public.profile_role else public.profiles.role end,
        updated_at = public.current_timestamp_utc();
  return new;
end;
$$;

create or replace trigger trg_auth_user_created
  after insert or update on auth.users
  for each row execute procedure public.sync_profile_from_auth();

create or replace function public.has_active_premium(check_user uuid default auth.uid())
returns boolean
language sql
stable
as $$
  select exists (
    select 1 from public.subscriptions
    where user_id = check_user
      and status in ('active', 'trial')
      and plan_name <> 'free'
      and coalesce(expires_at, now() + interval '100 years') > now()
  );
$$;

create or replace function public.enforce_generation_limits()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  profile_record public.profiles%rowtype;
  premium_active boolean;
  error_message text := 'Your free plan has ended. Upgrade to Premium to continue generating unlimited Lesson Plans and Timetables.';
begin
  select * into profile_record from public.profiles where id = new.user_id for update;
  if profile_record.id is null then
    raise exception 'Profile record not found for generation request.';
  end if;

  premium_active := public.has_active_premium(new.user_id);
  if premium_active then
    return new;
  end if;

  if tg_table_name = 'lesson_plans' then
    if profile_record.free_lesson_plan_balance <= 0 then
      raise exception '%', error_message;
    end if;
    update public.profiles
      set free_lesson_plan_balance = free_lesson_plan_balance - 1,
          free_credits_remaining = greatest(free_credits_remaining - 1, 0),
          updated_at = public.current_timestamp_utc()
      where id = new.user_id;
  elsif tg_table_name = 'timetable_projects' then
    if profile_record.free_timetable_balance <= 0 then
      raise exception '%', error_message;
    end if;
    update public.profiles
      set free_timetable_balance = free_timetable_balance - 1,
          free_credits_remaining = greatest(free_credits_remaining - 1, 0),
          updated_at = public.current_timestamp_utc()
      where id = new.user_id;
  end if;
  return new;
end;
$$;

create or replace trigger trg_lesson_plan_limits
  before insert on public.lesson_plans
  for each row execute procedure public.enforce_generation_limits();

create or replace trigger trg_timetable_limits
  before insert on public.timetable_projects
  for each row execute procedure public.enforce_generation_limits();

create or replace function public.activate_subscription(
  target_user uuid,
  target_plan public.subscription_plan,
  payment_reference text,
  paid_amount numeric,
  paid_currency text,
  provider_data jsonb default '{}'::jsonb
)
returns public.subscriptions
language plpgsql
security definer
set search_path = public
as $$
declare
  subscription_row public.subscriptions;
  duration interval;
begin
  duration := case target_plan
    when 'starter_monthly' then interval '1 month'
    when 'professional_quarterly' then interval '3 months'
    when 'business_semi_annual' then interval '6 months'
    when 'enterprise_annual' then interval '12 months'
    else interval '0 days'
  end;

  update public.subscriptions
    set status = 'expired', updated_at = public.current_timestamp_utc()
    where user_id = target_user and status in ('active', 'trial');

  insert into public.subscriptions (
    user_id, plan_name, status, starts_at, expires_at, amount_paid, currency, provider_reference, metadata
  ) values (
    target_user,
    target_plan,
    'active',
    public.current_timestamp_utc(),
    public.current_timestamp_utc() + duration,
    paid_amount,
    paid_currency,
    payment_reference,
    provider_data
  )
  returning * into subscription_row;

  insert into public.notifications (user_id, title, message)
  values (
    target_user,
    'Subscription activated',
    format('Your %s plan is now active and expires on %s.', replace(target_plan::text, '_', ' '), subscription_row.expires_at::date)
  );

  return subscription_row;
end;
$$;

create or replace function public.expire_due_subscriptions()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  affected_count integer := 0;
begin
  update public.subscriptions
    set status = 'expired', updated_at = public.current_timestamp_utc()
    where status = 'active' and expires_at <= public.current_timestamp_utc();
  get diagnostics affected_count = row_count;

  insert into public.notifications (user_id, title, message)
  select user_id, 'Subscription expired', 'Your premium access has expired. Renew to restore unlimited generation.'
  from public.subscriptions
  where status = 'expired' and updated_at >= public.current_timestamp_utc() - interval '5 minutes';

  return affected_count;
end;
$$;

create or replace function public.reset_usage_balances(target_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles
    set free_lesson_plan_balance = 3,
        free_timetable_balance = 3,
        free_credits_remaining = 6,
        updated_at = public.current_timestamp_utc()
    where id = target_user;
end;
$$;

create trigger trg_profiles_updated_at before update on public.profiles for each row execute procedure public.set_updated_at();
create trigger trg_subscriptions_updated_at before update on public.subscriptions for each row execute procedure public.set_updated_at();
create trigger trg_lesson_plans_updated_at before update on public.lesson_plans for each row execute procedure public.set_updated_at();
create trigger trg_timetable_updated_at before update on public.timetable_projects for each row execute procedure public.set_updated_at();
create trigger trg_templates_updated_at before update on public.uploaded_templates for each row execute procedure public.set_updated_at();
create trigger trg_payments_updated_at before update on public.payments for each row execute procedure public.set_updated_at();
create trigger trg_settings_updated_at before update on public.settings for each row execute procedure public.set_updated_at();
create trigger trg_timetable_link_submissions_updated_at before update on public.timetable_link_submissions for each row execute procedure public.set_updated_at();

alter table public.profiles enable row level security;
alter table public.subscriptions enable row level security;
alter table public.lesson_plans enable row level security;
alter table public.timetable_projects enable row level security;
alter table public.uploaded_templates enable row level security;
alter table public.generated_files enable row level security;
alter table public.payments enable row level security;
alter table public.ai_usage enable row level security;
alter table public.notifications enable row level security;
alter table public.settings enable row level security;
alter table public.timetable_link_submissions enable row level security;

create policy "profiles_select_own_or_admin" on public.profiles for select using (auth.uid() = id or public.is_super_admin());
create policy "profiles_update_own_or_admin" on public.profiles for update using (auth.uid() = id or public.is_super_admin()) with check (auth.uid() = id or public.is_super_admin());
create policy "profiles_insert_self" on public.profiles for insert with check (auth.uid() = id or public.is_super_admin());

create policy "subscriptions_select_own_or_admin" on public.subscriptions for select using (auth.uid() = user_id or public.is_super_admin());
create policy "subscriptions_admin_manage" on public.subscriptions for all using (public.is_super_admin()) with check (public.is_super_admin());

create policy "lesson_plans_select_own_or_admin" on public.lesson_plans for select using (auth.uid() = user_id or public.is_super_admin());
create policy "lesson_plans_insert_own_or_admin" on public.lesson_plans for insert with check (auth.uid() = user_id or public.is_super_admin());
create policy "lesson_plans_update_own_or_admin" on public.lesson_plans for update using (auth.uid() = user_id or public.is_super_admin()) with check (auth.uid() = user_id or public.is_super_admin());
create policy "lesson_plans_delete_own_or_admin" on public.lesson_plans for delete using (auth.uid() = user_id or public.is_super_admin());

create policy "timetable_select_own_or_admin" on public.timetable_projects for select using (auth.uid() = user_id or public.is_super_admin());
create policy "timetable_insert_own_or_admin" on public.timetable_projects for insert with check (auth.uid() = user_id or public.is_super_admin());
create policy "timetable_update_own_or_admin" on public.timetable_projects for update using (auth.uid() = user_id or public.is_super_admin()) with check (auth.uid() = user_id or public.is_super_admin());
create policy "timetable_delete_own_or_admin" on public.timetable_projects for delete using (auth.uid() = user_id or public.is_super_admin());

create policy "timetable_link_submissions_select_own_or_admin" on public.timetable_link_submissions for select using (
  exists (
    select 1 from public.timetable_projects
    where id = timetable_project_id
      and (user_id = auth.uid() or public.is_super_admin())
  )
);
create policy "timetable_link_submissions_update_own_or_admin" on public.timetable_link_submissions for update using (
  exists (
    select 1 from public.timetable_projects
    where id = timetable_project_id
      and (user_id = auth.uid() or public.is_super_admin())
  )
) with check (
  exists (
    select 1 from public.timetable_projects
    where id = timetable_project_id
      and (user_id = auth.uid() or public.is_super_admin())
  )
);
create policy "timetable_link_submissions_delete_own_or_admin" on public.timetable_link_submissions for delete using (
  exists (
    select 1 from public.timetable_projects
    where id = timetable_project_id
      and (user_id = auth.uid() or public.is_super_admin())
  )
);

create policy "templates_select_own_or_admin" on public.uploaded_templates for select using (auth.uid() = user_id or public.is_super_admin() or is_default = true);
create policy "templates_insert_own_or_admin" on public.uploaded_templates for insert with check (auth.uid() = user_id or public.is_super_admin());
create policy "templates_update_own_or_admin" on public.uploaded_templates for update using (auth.uid() = user_id or public.is_super_admin()) with check (auth.uid() = user_id or public.is_super_admin());
create policy "templates_delete_own_or_admin" on public.uploaded_templates for delete using (auth.uid() = user_id or public.is_super_admin());

create policy "generated_files_select_own_or_admin" on public.generated_files for select using (auth.uid() = user_id or public.is_super_admin());
create policy "generated_files_insert_own_or_admin" on public.generated_files for insert with check (auth.uid() = user_id or public.is_super_admin());
create policy "generated_files_delete_own_or_admin" on public.generated_files for delete using (auth.uid() = user_id or public.is_super_admin());

create policy "payments_select_own_or_admin" on public.payments for select using (auth.uid() = user_id or public.is_super_admin());
create policy "payments_insert_own_or_admin" on public.payments for insert with check (auth.uid() = user_id or public.is_super_admin());
create policy "payments_update_admin_only" on public.payments for update using (public.is_super_admin()) with check (public.is_super_admin());

create policy "ai_usage_select_own_or_admin" on public.ai_usage for select using (auth.uid() = user_id or public.is_super_admin());
create policy "ai_usage_insert_own_or_admin" on public.ai_usage for insert with check (auth.uid() = user_id or public.is_super_admin());
create policy "ai_usage_update_admin_only" on public.ai_usage for update using (public.is_super_admin()) with check (public.is_super_admin());

create policy "notifications_select_own_or_global_or_admin" on public.notifications for select using (auth.uid() = user_id or is_global = true or public.is_super_admin());
create policy "notifications_insert_admin_or_self" on public.notifications for insert with check (auth.uid() = user_id or public.is_super_admin());
create policy "notifications_update_own_or_admin" on public.notifications for update using (auth.uid() = user_id or public.is_super_admin()) with check (auth.uid() = user_id or public.is_super_admin());

create policy "settings_select_authenticated" on public.settings for select using (auth.role() = 'authenticated');
create policy "settings_admin_manage" on public.settings for all using (public.is_super_admin()) with check (public.is_super_admin());

insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true), ('templates', 'templates', false), ('exports', 'exports', false)
on conflict (id) do nothing;

create policy "avatars_read_public" on storage.objects for select using (bucket_id = 'avatars');
create policy "avatars_upload_own" on storage.objects for insert with check (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "avatars_update_own" on storage.objects for update using (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "avatars_delete_own" on storage.objects for delete using (bucket_id = 'avatars' and auth.uid()::text = (storage.foldername(name))[1]);

create policy "templates_select_own_storage" on storage.objects for select using (bucket_id = 'templates' and (auth.uid()::text = (storage.foldername(name))[1] or public.is_super_admin()));
create policy "templates_insert_own_storage" on storage.objects for insert with check (bucket_id = 'templates' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "templates_update_own_storage" on storage.objects for update using (bucket_id = 'templates' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "templates_delete_own_storage" on storage.objects for delete using (bucket_id = 'templates' and auth.uid()::text = (storage.foldername(name))[1]);

create policy "exports_select_own_storage" on storage.objects for select using (bucket_id = 'exports' and (auth.uid()::text = (storage.foldername(name))[1] or public.is_super_admin()));
create policy "exports_insert_own_storage" on storage.objects for insert with check (bucket_id = 'exports' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "exports_delete_own_storage" on storage.objects for delete using (bucket_id = 'exports' and auth.uid()::text = (storage.foldername(name))[1]);

insert into public.settings (key, value, description)
values
  ('ai_provider', '{"default": "openai", "fallbacks": ["gemini", "claude"]}'::jsonb, 'Controls provider routing inside Edge Functions.'),
  ('pricing', '{"starter_monthly": 2000, "professional_quarterly": 5000, "business_semi_annual": 10000, "enterprise_annual": 18000, "currency": "NGN"}'::jsonb, 'Canonical pricing values.'),
  ('rate_limits', '{"lesson_plan_per_hour": 20, "timetable_per_hour": 10, "contact_per_hour": 5}'::jsonb, 'Soft rate-limit guidance for Edge Functions.')
on conflict (key) do nothing;


do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'timetable_link_submissions'
  ) then
    execute 'alter publication supabase_realtime add table public.timetable_link_submissions';
  end if;
end $$;

-- ===================================================================
-- AI VIDEO GENERATION MODULE
-- Additive only: new enum values, new tables, one new profiles column.
-- No existing table schema or RLS policy is modified.
-- ===================================================================

alter type public.ai_request_type add value if not exists 'video';

create type public.video_generation_status as enum (
  'queued', 'initializing', 'generating', 'rendering', 'encoding', 'completed', 'failed', 'cancelled'
);

alter table public.profiles
  add column if not exists video_free_generation_used boolean not null default false;

create table if not exists public.video_generations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  prompt text not null,
  negative_prompt text,
  video_style text,
  aspect_ratio text not null default '16:9',
  resolution text not null default '1080p',
  duration_seconds integer not null check (duration_seconds > 0 and duration_seconds <= 300),
  frame_rate integer not null default 24,
  seed bigint,
  status public.video_generation_status not null default 'queued',
  progress_percent integer not null default 0 check (progress_percent >= 0 and progress_percent <= 100),
  stage_label text,
  estimated_seconds_remaining integer,
  job_id text,
  api_provider text,
  preview_url text,
  provider_download_url text,
  storage_path text,
  storage_bucket text not null default 'videos',
  file_size_bytes bigint,
  generation_time_ms integer,
  error_message text,
  used_free_generation boolean not null default false,
  created_at timestamptz not null default public.current_timestamp_utc(),
  updated_at timestamptz not null default public.current_timestamp_utc(),
  completed_at timestamptz
);
create index if not exists idx_video_generations_user_created on public.video_generations(user_id, created_at desc);
create index if not exists idx_video_generations_status on public.video_generations(status);
create index if not exists idx_video_generations_job_id on public.video_generations(job_id);

create table if not exists public.video_download_history (
  id uuid primary key default gen_random_uuid(),
  video_generation_id uuid not null references public.video_generations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  downloaded_at timestamptz not null default public.current_timestamp_utc()
);
create index if not exists idx_video_download_history_user_created on public.video_download_history(user_id, downloaded_at desc);
create index if not exists idx_video_download_history_generation on public.video_download_history(video_generation_id);

-- Single-row, admin-only table. api_key/bearer_token are ALWAYS encrypted
-- ciphertext (never plaintext) written exclusively by the
-- save-video-api-settings Edge Function using the VIDEO_API_ENCRYPTION_KEY
-- secret. No RLS policy grants any non-admin role access to this table.
create table if not exists public.video_api_settings (
  id uuid primary key default gen_random_uuid(),
  provider_name text not null default 'custom',
  api_url text,
  api_key_encrypted text,
  bearer_token_encrypted text,
  custom_headers jsonb not null default '{}'::jsonb,
  timeout_ms integer not null default 60000,
  retry_attempts integer not null default 2,
  polling_interval_seconds integer not null default 6,
  webhook_url text,
  default_model text,
  default_resolution text not null default '1080p',
  max_duration_seconds integer not null default 300,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default public.current_timestamp_utc(),
  updated_at timestamptz not null default public.current_timestamp_utc()
);

create table if not exists public.video_cooldowns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  cooldown_start timestamptz not null default public.current_timestamp_utc(),
  cooldown_end timestamptz not null,
  cooldown_date date not null default (public.current_timestamp_utc())::date,
  reason text not null default 'quota_exceeded',
  created_at timestamptz not null default public.current_timestamp_utc()
);
create index if not exists idx_video_cooldowns_user_end on public.video_cooldowns(user_id, cooldown_end desc);

-- ---------------------------------------------------------------
-- Helper functions
-- ---------------------------------------------------------------

create or replace function public.active_video_cooldown(check_user uuid default auth.uid())
returns public.video_cooldowns
language sql
stable
as $$
  select * from public.video_cooldowns
  where user_id = check_user and cooldown_end > public.current_timestamp_utc()
  order by cooldown_end desc
  limit 1;
$$;

create or replace function public.start_video_cooldown(target_user uuid, cooldown_reason text default 'quota_exceeded')
returns public.video_cooldowns
language plpgsql
security definer
set search_path = public
as $$
declare
  existing public.video_cooldowns;
  new_row public.video_cooldowns;
begin
  -- Only one cooldown may be triggered per user within any rolling 24-hour period.
  select * into existing from public.video_cooldowns
    where user_id = target_user and cooldown_start >= public.current_timestamp_utc() - interval '24 hours'
    order by cooldown_start desc
    limit 1;

  if found then
    return existing;
  end if;

  insert into public.video_cooldowns (user_id, cooldown_start, cooldown_end, cooldown_date, reason)
  values (
    target_user,
    public.current_timestamp_utc(),
    public.current_timestamp_utc() + interval '4 hours',
    (public.current_timestamp_utc())::date,
    cooldown_reason
  )
  returning * into new_row;

  insert into public.notifications (user_id, title, message)
  values (
    target_user,
    'Video cooldown started',
    'Generation limit reached. Please wait until your cooldown expires.'
  );

  return new_row;
end;
$$;

create or replace function public.reset_video_free_generation(target_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles set video_free_generation_used = false, updated_at = public.current_timestamp_utc() where id = target_user;
end;
$$;

create or replace function public.reset_video_cooldown(target_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.video_cooldowns
    set cooldown_end = public.current_timestamp_utc()
    where user_id = target_user and cooldown_end > public.current_timestamp_utc();
end;
$$;

-- Defense-in-depth: this mirrors the exact two-layer pattern already used
-- for lesson_plans/timetable_projects (public.enforce_generation_limits).
-- It can never be bypassed by calling Supabase directly, regardless of
-- what the Edge Function pre-check does.
create or replace function public.enforce_video_generation_limits()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  profile_record public.profiles%rowtype;
  premium_active boolean;
  cooldown_row public.video_cooldowns;
  free_used_message text := 'You''ve used your free AI video generation. Upgrade your plan to continue creating premium videos.';
  cooldown_message text := 'Generation limit reached. Please wait until your cooldown expires.';
begin
  select * into profile_record from public.profiles where id = new.user_id for update;
  if profile_record.id is null then
    raise exception 'Profile record not found for video generation request.';
  end if;

  premium_active := public.has_active_premium(new.user_id);

  if not premium_active then
    if profile_record.video_free_generation_used then
      raise exception '%', free_used_message;
    end if;
    update public.profiles
      set video_free_generation_used = true,
          updated_at = public.current_timestamp_utc()
      where id = new.user_id;
    new.used_free_generation := true;
  else
    select * into cooldown_row from public.active_video_cooldown(new.user_id);
    if cooldown_row.id is not null then
      raise exception '%', cooldown_message;
    end if;
  end if;

  return new;
end;
$$;

create or replace trigger trg_video_generation_limits
  before insert on public.video_generations
  for each row execute procedure public.enforce_video_generation_limits();

create trigger trg_video_generations_updated_at before update on public.video_generations for each row execute procedure public.set_updated_at();
create trigger trg_video_api_settings_updated_at before update on public.video_api_settings for each row execute procedure public.set_updated_at();

-- ---------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------

alter table public.video_generations enable row level security;
alter table public.video_download_history enable row level security;
alter table public.video_api_settings enable row level security;
alter table public.video_cooldowns enable row level security;

create policy "video_generations_select_own_or_admin" on public.video_generations for select using (auth.uid() = user_id or public.is_super_admin());
create policy "video_generations_insert_own_or_admin" on public.video_generations for insert with check (auth.uid() = user_id or public.is_super_admin());
create policy "video_generations_update_own_or_admin" on public.video_generations for update using (auth.uid() = user_id or public.is_super_admin()) with check (auth.uid() = user_id or public.is_super_admin());
create policy "video_generations_delete_own_or_admin" on public.video_generations for delete using (auth.uid() = user_id or public.is_super_admin());

create policy "video_download_history_select_own_or_admin" on public.video_download_history for select using (auth.uid() = user_id or public.is_super_admin());
create policy "video_download_history_insert_own_or_admin" on public.video_download_history for insert with check (auth.uid() = user_id or public.is_super_admin());

-- video_api_settings: admin-only, no exceptions. Not even a user can read their own row (there is none).
create policy "video_api_settings_admin_only" on public.video_api_settings for all using (public.is_super_admin()) with check (public.is_super_admin());

create policy "video_cooldowns_select_own_or_admin" on public.video_cooldowns for select using (auth.uid() = user_id or public.is_super_admin());
create policy "video_cooldowns_admin_manage" on public.video_cooldowns for all using (public.is_super_admin()) with check (public.is_super_admin());

-- ---------------------------------------------------------------
-- Storage: private "videos" bucket, signed URLs only (see utils.ts /
-- submit-video-generation, check-video-status Edge Functions). Mirrors
-- the existing "exports" bucket pattern exactly.
-- ---------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('videos', 'videos', false)
on conflict (id) do nothing;

create policy "videos_select_own_storage" on storage.objects for select using (bucket_id = 'videos' and (auth.uid()::text = (storage.foldername(name))[1] or public.is_super_admin()));
create policy "videos_insert_own_storage" on storage.objects for insert with check (bucket_id = 'videos' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "videos_delete_own_storage" on storage.objects for delete using (bucket_id = 'videos' and (auth.uid()::text = (storage.foldername(name))[1] or public.is_super_admin()));

-- ---------------------------------------------------------------
-- Settings: updated pricing ladder + new video quota setting.
-- Existing plan_name enum values are unchanged, only price/quota data.
-- ---------------------------------------------------------------

insert into public.settings (key, value, description)
values
  ('pricing', '{"starter_monthly": 3000, "professional_quarterly": 8000, "business_semi_annual": 14000, "enterprise_annual": 25000, "currency": "NGN"}'::jsonb, 'Canonical pricing values.'),
  ('video_generation_quota', '{"starter_monthly": 10, "professional_quarterly": 30, "business_semi_annual": 80, "enterprise_annual": 250}'::jsonb, 'AI video generations allowed per 30-day cycle, per plan. Admin-editable.')
on conflict (key) do update set value = excluded.value, updated_at = public.current_timestamp_utc();

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'video_generations'
  ) then
    execute 'alter publication supabase_realtime add table public.video_generations';
  end if;
end $$;

-- ===================================================================
-- TEXT-TO-AUDIO (DOCUMENT-TO-SPEECH) MODULE
-- Additive only: new enum values, new tables, one new profiles column.
-- No existing table schema or RLS policy is modified. Access is unified
-- with the existing site-wide `subscriptions` table via
-- public.has_active_premium() — there is NO separate audio subscription
-- product or price.
-- ===================================================================

alter type public.ai_request_type add value if not exists 'audio';

create type public.audio_generation_status as enum (
  'queued', 'extracting', 'generating', 'encoding', 'completed', 'failed', 'cancelled'
);

alter table public.profiles
  add column if not exists audio_free_generation_used boolean not null default false;

-- Admin-editable catalogue of voices contributed by whichever providers are
-- active. Not hardcoded in frontend or Edge Function code.
create table if not exists public.audio_voices (
  id uuid primary key default gen_random_uuid(),
  provider text not null, -- 'amazon_polly' | 'elevenlabs' | 'google_tts'
  voice_id text not null,
  gender text not null, -- 'male' | 'female'
  accent text not null, -- 'nigerian' | 'american' | 'british'
  label text not null,
  sample_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default public.current_timestamp_utc(),
  updated_at timestamptz not null default public.current_timestamp_utc()
);
create index if not exists idx_audio_voices_filter on public.audio_voices(gender, accent, is_active);
create unique index if not exists idx_audio_voices_provider_voice on public.audio_voices(provider, voice_id);

create table if not exists public.audio_generations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  source_file_name text,
  source_file_path text,
  source_file_type text,
  source_text text,
  provider text, -- resolved provider: 'amazon_polly' | 'elevenlabs' | 'google_tts'
  voice_id text,
  gender text,
  accent text,
  speaking_rate numeric(4,2) not null default 1.0,
  pitch numeric(4,2),
  output_format text not null default 'mp3',
  status public.audio_generation_status not null default 'queued',
  stage_label text,
  job_id text,
  storage_path text,
  storage_bucket text not null default 'audio',
  duration_seconds numeric(10,2),
  file_size_bytes bigint,
  generation_time_ms integer,
  error_message text,
  used_free_generation boolean not null default false,
  created_at timestamptz not null default public.current_timestamp_utc(),
  updated_at timestamptz not null default public.current_timestamp_utc(),
  completed_at timestamptz
);
create index if not exists idx_audio_generations_user_created on public.audio_generations(user_id, created_at desc);
create index if not exists idx_audio_generations_status on public.audio_generations(status);
create index if not exists idx_audio_generations_job_id on public.audio_generations(job_id);

create table if not exists public.audio_download_history (
  id uuid primary key default gen_random_uuid(),
  audio_generation_id uuid not null references public.audio_generations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  downloaded_at timestamptz not null default public.current_timestamp_utc()
);
create index if not exists idx_audio_download_history_user_created on public.audio_download_history(user_id, downloaded_at desc);
create index if not exists idx_audio_download_history_generation on public.audio_download_history(audio_generation_id);

-- One row per provider (amazon_polly / elevenlabs / google_tts). api_key/
-- bearer_token/credentials are ALWAYS encrypted ciphertext (never
-- plaintext), written exclusively by the save-audio-api-settings Edge
-- Function using the AUDIO_API_ENCRYPTION_KEY secret. No RLS policy grants
-- any non-admin role access to this table.
create table if not exists public.audio_api_settings (
  id uuid primary key default gen_random_uuid(),
  provider_name text not null unique, -- 'amazon_polly' | 'elevenlabs' | 'google_tts'
  api_url text,
  api_key_encrypted text,
  bearer_token_encrypted text,
  credentials_encrypted text, -- for providers needing a JSON credential blob (e.g. Google service account)
  custom_headers jsonb not null default '{}'::jsonb,
  timeout_ms integer not null default 30000,
  retry_attempts integer not null default 2,
  is_active boolean not null default false,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default public.current_timestamp_utc(),
  updated_at timestamptz not null default public.current_timestamp_utc()
);

create table if not exists public.audio_cooldowns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  cooldown_start timestamptz not null default public.current_timestamp_utc(),
  cooldown_end timestamptz not null,
  cooldown_date date not null default (public.current_timestamp_utc())::date,
  reason text not null default 'quota_exceeded',
  created_at timestamptz not null default public.current_timestamp_utc()
);
create index if not exists idx_audio_cooldowns_user_end on public.audio_cooldowns(user_id, cooldown_end desc);

-- ---------------------------------------------------------------
-- Helper functions (mirrors public.active_video_cooldown / start_video_cooldown)
-- ---------------------------------------------------------------

create or replace function public.active_audio_cooldown(check_user uuid default auth.uid())
returns public.audio_cooldowns
language sql
stable
as $$
  select * from public.audio_cooldowns
  where user_id = check_user and cooldown_end > public.current_timestamp_utc()
  order by cooldown_end desc
  limit 1;
$$;

create or replace function public.start_audio_cooldown(target_user uuid, cooldown_reason text default 'quota_exceeded')
returns public.audio_cooldowns
language plpgsql
security definer
set search_path = public
as $$
declare
  existing public.audio_cooldowns;
  new_row public.audio_cooldowns;
begin
  -- Only one cooldown may be triggered per user within any rolling 24-hour period.
  select * into existing from public.audio_cooldowns
    where user_id = target_user and cooldown_start >= public.current_timestamp_utc() - interval '24 hours'
    order by cooldown_start desc
    limit 1;

  if found then
    return existing;
  end if;

  insert into public.audio_cooldowns (user_id, cooldown_start, cooldown_end, cooldown_date, reason)
  values (
    target_user,
    public.current_timestamp_utc(),
    public.current_timestamp_utc() + interval '4 hours',
    (public.current_timestamp_utc())::date,
    cooldown_reason
  )
  returning * into new_row;

  insert into public.notifications (user_id, title, message)
  values (
    target_user,
    'Audio cooldown started',
    'Generation limit reached. Please wait until your cooldown expires.'
  );

  return new_row;
end;
$$;

create or replace function public.reset_audio_free_generation(target_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles set audio_free_generation_used = false, updated_at = public.current_timestamp_utc() where id = target_user;
end;
$$;

create or replace function public.reset_audio_cooldown(target_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.audio_cooldowns
    set cooldown_end = public.current_timestamp_utc()
    where user_id = target_user and cooldown_end > public.current_timestamp_utc();
end;
$$;

-- Defense-in-depth: mirrors public.enforce_video_generation_limits exactly.
-- Free-audio gate applies ONLY to users with no active site-wide
-- subscription; any subscriber on any of the four plans skips straight to
-- the cooldown check, since paid access is unified across the platform.
create or replace function public.enforce_audio_generation_limits()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  profile_record public.profiles%rowtype;
  premium_active boolean;
  cooldown_row public.audio_cooldowns;
  free_used_message text := 'You''ve used your free AI audio generation. Upgrade your plan to continue creating premium audio.';
  cooldown_message text := 'Generation limit reached. Please wait until your cooldown expires.';
begin
  select * into profile_record from public.profiles where id = new.user_id for update;
  if profile_record.id is null then
    raise exception 'Profile record not found for audio generation request.';
  end if;

  premium_active := public.has_active_premium(new.user_id);

  if not premium_active then
    if profile_record.audio_free_generation_used then
      raise exception '%', free_used_message;
    end if;
    update public.profiles
      set audio_free_generation_used = true,
          updated_at = public.current_timestamp_utc()
      where id = new.user_id;
    new.used_free_generation := true;
  else
    select * into cooldown_row from public.active_audio_cooldown(new.user_id);
    if cooldown_row.id is not null then
      raise exception '%', cooldown_message;
    end if;
  end if;

  return new;
end;
$$;

create or replace trigger trg_audio_generation_limits
  before insert on public.audio_generations
  for each row execute procedure public.enforce_audio_generation_limits();

create trigger trg_audio_generations_updated_at before update on public.audio_generations for each row execute procedure public.set_updated_at();
create trigger trg_audio_api_settings_updated_at before update on public.audio_api_settings for each row execute procedure public.set_updated_at();
create trigger trg_audio_voices_updated_at before update on public.audio_voices for each row execute procedure public.set_updated_at();

-- ---------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------

alter table public.audio_generations enable row level security;
alter table public.audio_download_history enable row level security;
alter table public.audio_api_settings enable row level security;
alter table public.audio_cooldowns enable row level security;
alter table public.audio_voices enable row level security;

create policy "audio_generations_select_own_or_admin" on public.audio_generations for select using (auth.uid() = user_id or public.is_super_admin());
create policy "audio_generations_insert_own_or_admin" on public.audio_generations for insert with check (auth.uid() = user_id or public.is_super_admin());
create policy "audio_generations_update_own_or_admin" on public.audio_generations for update using (auth.uid() = user_id or public.is_super_admin()) with check (auth.uid() = user_id or public.is_super_admin());
create policy "audio_generations_delete_own_or_admin" on public.audio_generations for delete using (auth.uid() = user_id or public.is_super_admin());

create policy "audio_download_history_select_own_or_admin" on public.audio_download_history for select using (auth.uid() = user_id or public.is_super_admin());
create policy "audio_download_history_insert_own_or_admin" on public.audio_download_history for insert with check (auth.uid() = user_id or public.is_super_admin());

-- audio_api_settings: admin-only, no exceptions. Not even a user can read their own row (there is none).
create policy "audio_api_settings_admin_only" on public.audio_api_settings for all using (public.is_super_admin()) with check (public.is_super_admin());

create policy "audio_cooldowns_select_own_or_admin" on public.audio_cooldowns for select using (auth.uid() = user_id or public.is_super_admin());
create policy "audio_cooldowns_admin_manage" on public.audio_cooldowns for all using (public.is_super_admin()) with check (public.is_super_admin());

-- Any authenticated user can read audio_voices for the voice picker; only
-- an admin can create/edit/delete voice catalogue rows.
create policy "audio_voices_select_authenticated" on public.audio_voices for select using (auth.role() = 'authenticated');
create policy "audio_voices_admin_manage" on public.audio_voices for all using (public.is_super_admin()) with check (public.is_super_admin());

-- ---------------------------------------------------------------
-- Storage: private buckets, signed URLs only.
--   audio-documents — original uploaded source files (doc/docx/pdf/rtf/txt/odt)
--   audio           — generated audio output (mp3/wav)
-- Mirrors the existing "exports"/"videos" bucket pattern exactly.
-- ---------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('audio-documents', 'audio-documents', false), ('audio', 'audio', false)
on conflict (id) do nothing;

create policy "audio_documents_select_own_storage" on storage.objects for select using (bucket_id = 'audio-documents' and (auth.uid()::text = (storage.foldername(name))[1] or public.is_super_admin()));
create policy "audio_documents_insert_own_storage" on storage.objects for insert with check (bucket_id = 'audio-documents' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "audio_documents_delete_own_storage" on storage.objects for delete using (bucket_id = 'audio-documents' and (auth.uid()::text = (storage.foldername(name))[1] or public.is_super_admin()));

create policy "audio_select_own_storage" on storage.objects for select using (bucket_id = 'audio' and (auth.uid()::text = (storage.foldername(name))[1] or public.is_super_admin()));
create policy "audio_insert_own_storage" on storage.objects for insert with check (bucket_id = 'audio' and auth.uid()::text = (storage.foldername(name))[1]);
create policy "audio_delete_own_storage" on storage.objects for delete using (bucket_id = 'audio' and (auth.uid()::text = (storage.foldername(name))[1] or public.is_super_admin()));

-- ---------------------------------------------------------------
-- Settings: audio quota + max-characters-per-generation, per plan.
-- Pricing is unchanged by this module (already ₦3,000/₦8,000/₦14,000/
-- ₦25,000 from prior work) — audio unlocks via the existing site-wide
-- subscription, there is no separate audio price to add here.
-- ---------------------------------------------------------------

insert into public.settings (key, value, description)
values
  ('audio_generation_quota', '{"starter_monthly": 20, "professional_quarterly": 60, "business_semi_annual": 150, "enterprise_annual": 400}'::jsonb, 'AI text-to-audio generations allowed per 30-day cycle, per plan. Admin-editable.'),
  ('audio_max_characters', '{"starter_monthly": 20000, "professional_quarterly": 40000, "business_semi_annual": 80000, "enterprise_annual": 150000}'::jsonb, 'Maximum extracted-text characters allowed per single audio generation, per plan. Admin-editable.'),
  ('audio_upload_max_mb', '20'::jsonb, 'Maximum source document upload size in MB. Admin-editable.')
on conflict (key) do update set value = excluded.value, updated_at = public.current_timestamp_utc();

-- Seed a small starter catalogue so the voice picker is never empty before
-- an admin configures providers. Admin can edit/deactivate/add more via
-- Super Admin → AI Audio → Manage Voices.
insert into public.audio_voices (provider, voice_id, gender, accent, label, is_active)
values
  ('amazon_polly', 'Ezinne', 'female', 'nigerian', 'Ezinne (Nigerian, Female)', true),
  ('amazon_polly', 'Joanna', 'female', 'american', 'Joanna (American, Female)', true),
  ('amazon_polly', 'Matthew', 'male', 'american', 'Matthew (American, Male)', true),
  ('amazon_polly', 'Brian', 'male', 'british', 'Brian (British, Male)', true),
  ('amazon_polly', 'Amy', 'female', 'british', 'Amy (British, Female)', true),
  ('google_tts', 'en-NG-Standard-A', 'female', 'nigerian', 'Nigerian English A (Female)', true),
  ('google_tts', 'en-NG-Standard-B', 'male', 'nigerian', 'Nigerian English B (Male)', true),
  ('google_tts', 'en-GB-Wavenet-B', 'male', 'british', 'Wavenet British (Male)', true),
  ('google_tts', 'en-US-Wavenet-F', 'female', 'american', 'Wavenet American (Female)', true)
on conflict (provider, voice_id) do nothing;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'audio_generations'
  ) then
    execute 'alter publication supabase_realtime add table public.audio_generations';
  end if;
end $$;
