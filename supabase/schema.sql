-- ============================================================================
-- TShare — Supabase schema
--
-- Run this file once in the Supabase SQL editor (or with `supabase db push`).
-- It creates the data model, RLS policies, private storage bucket, code
-- namespace guards, claim/creation rate-limit ledgers and pg_cron cleanup.
--
-- Security model:
--   * Browsers can read/delete only their own shares, read their own dropboxes
--     and custom code, and toggle a dropbox open/paused.
--   * Share creation, claims, premium claims, dropbox creation and account
--     deletion run inside Edge Functions with the service-role key.
--   * Files live in the private `share-files` bucket. Recipients only ever get
--     short-lived signed URLs issued by the claim-share function.
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ----------------------------------------------------------------------------
-- Tables
-- ----------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default 'Member'
    check (char_length(display_name) between 1 and 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.dropboxes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  code text not null,
  name text not null check (char_length(name) between 2 and 60),
  active boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dropboxes_code_format
    check (code ~ '^[A-HJ-NP-Z2-9]{4}([A-HJ-NP-Z2-9]{2})?$')
);

create unique index if not exists dropboxes_code_key on public.dropboxes (code);
create index if not exists dropboxes_owner_idx on public.dropboxes (owner_id, created_at desc);

create table if not exists public.shares (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  -- Nullable: visitors can create a share without an account. Authenticated
  -- shares carry the owner so they appear on the dashboard and cascade on
  -- account deletion.
  owner_id uuid references auth.users (id) on delete cascade,
  type text not null check (type in ('text', 'image', 'file')),
  content text,
  file_path text,
  file_name text,
  file_size bigint,
  mime_type text,
  has_password boolean not null default false,
  password_hash text,
  one_time boolean not null default false,
  claimed_at timestamptz,
  claim_count integer not null default 0 check (claim_count >= 0),
  expires_at timestamptz,
  ready boolean not null default true,
  upload_token text,
  dropbox_id uuid references public.dropboxes (id) on delete set null,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shares_code_format
    check (code ~ '^[A-HJ-NP-Z2-9]{4}([A-HJ-NP-Z2-9]{2})?$'),
  constraint shares_type_shape check (
    (type = 'text'
      and content is not null
      and char_length(content) between 1 and 25000
      and file_path is null
      and file_size is null)
    or
    (type in ('image', 'file')
      and file_path is not null
      and file_name is not null
      and file_size is not null
      and content is null)
  ),
  constraint shares_file_size check (
    file_size is null
    or (file_size > 0 and file_size <= 52428800 and (type <> 'image' or file_size <= 5242880))
  ),
  constraint shares_password_shape check (
    (has_password and password_hash is not null)
    or (not has_password and password_hash is null)
  ),
  constraint shares_expiry_sane check (expires_at is null or expires_at > created_at)
);

-- Keep re-runs safe for projects that created the earlier non-null column.
alter table public.shares alter column owner_id drop not null;

create unique index if not exists shares_code_key on public.shares (code);
create index if not exists shares_owner_idx on public.shares (owner_id, created_at desc);
create index if not exists shares_expiry_idx on public.shares (expires_at)
  where expires_at is not null;
create index if not exists shares_stale_idx on public.shares (created_at)
  where ready = false;
create index if not exists shares_dropbox_idx on public.shares (dropbox_id, created_at desc)
  where dropbox_id is not null;

create table if not exists public.custom_codes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  code text not null,
  active_until timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint custom_codes_code_format
    check (code ~ '^[A-HJ-NP-Z2-9]{4}([A-HJ-NP-Z2-9]{2})?$')
);

create unique index if not exists custom_codes_code_key on public.custom_codes (code);
create index if not exists custom_codes_active_idx on public.custom_codes (active_until);

create table if not exists public.purchase_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade,
  display_name text not null default 'A TShare member'
    check (char_length(display_name) between 1 and 40),
  code_hint text,
  plan text not null default 'Premium 30-day key',
  amount_cents integer not null default 0 check (amount_cents >= 0),
  provider text not null default 'simulated',
  provider_event_id text unique,
  created_at timestamptz not null default now()
);

create index if not exists purchase_events_created_idx
  on public.purchase_events (created_at desc);

-- One row per claim request. `ip_hash` is a salted hash, never an IP address.
create table if not exists public.claim_attempts (
  id bigint generated by default as identity primary key,
  ip_hash text not null,
  code text,
  outcome text not null default 'unknown',
  created_at timestamptz not null default now()
);

create index if not exists claim_attempts_ip_idx
  on public.claim_attempts (ip_hash, created_at desc);
create index if not exists claim_attempts_created_idx
  on public.claim_attempts (created_at);

-- One row per share creation request, used to throttle abusive uploaders.
create table if not exists public.share_creation_attempts (
  id bigint generated by default as identity primary key,
  ip_hash text,
  user_id uuid,
  outcome text not null default 'unknown',
  created_at timestamptz not null default now()
);

create index if not exists share_creation_user_idx
  on public.share_creation_attempts (user_id, created_at desc);
create index if not exists share_creation_ip_idx
  on public.share_creation_attempts (ip_hash, created_at desc);
create index if not exists share_creation_created_idx
  on public.share_creation_attempts (created_at);

-- Storage objects queued for deletion by the cleanup Edge Function.
create table if not exists public.storage_cleanup (
  id bigint generated by default as identity primary key,
  bucket_id text not null default 'share-files',
  object_path text not null,
  reason text not null default 'share-deleted',
  attempts integer not null default 0 check (attempts >= 0),
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint storage_cleanup_object_key unique (bucket_id, object_path)
);

create index if not exists storage_cleanup_pending_idx
  on public.storage_cleanup (created_at)
  where processed_at is null;

-- ----------------------------------------------------------------------------
-- Profiles are created automatically for every new auth user
-- ----------------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    left(
      coalesce(
        nullif(new.raw_user_meta_data ->> 'display_name', ''),
        nullif(new.raw_user_meta_data ->> 'full_name', ''),
        split_part(coalesce(new.email, 'member@tshare.local'), '@', 1),
        'Member'
      ),
      40
    )
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill profiles for accounts created before this schema was applied.
insert into public.profiles (id, display_name)
select
  u.id,
  left(
    coalesce(
      nullif(u.raw_user_meta_data ->> 'display_name', ''),
      split_part(coalesce(u.email, 'member@tshare.local'), '@', 1),
      'Member'
    ),
    40
  )
from auth.users u
on conflict (id) do nothing;

-- ----------------------------------------------------------------------------
-- Code namespace: prevents a code being used by a share, custom code and
-- dropbox at the same time. Advisory locks serialise concurrent reservations.
-- A share may reuse its owner's active custom code (premium share key).
-- ----------------------------------------------------------------------------

create or replace function public.enforce_code_namespace()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  conflict boolean := false;
begin
  perform pg_advisory_xact_lock(hashtextextended(upper(new.code), 0));

  if tg_table_name = 'shares' then
    select exists (
      select 1 from public.dropboxes d where d.code = new.code
    ) or exists (
      select 1 from public.custom_codes c
      where c.code = new.code
        and (
          new.owner_id is null
          or c.user_id is distinct from new.owner_id
          or c.active_until <= now()
        )
    ) or exists (
      select 1 from public.shares s
      where s.code = new.code and s.id <> new.id
    ) into conflict;

  elsif tg_table_name = 'custom_codes' then
    select exists (
      select 1 from public.dropboxes d where d.code = new.code
    ) or exists (
      select 1 from public.shares s
      where s.code = new.code
        and (s.owner_id is null or s.owner_id is distinct from new.user_id)
    ) or exists (
      select 1 from public.custom_codes c
      where c.code = new.code and c.user_id <> new.user_id
    ) into conflict;

  elsif tg_table_name = 'dropboxes' then
    select exists (
      select 1 from public.shares s where s.code = new.code
    ) or exists (
      select 1 from public.custom_codes c where c.code = new.code
    ) or exists (
      select 1 from public.dropboxes d
      where d.code = new.code and d.id <> new.id
    ) into conflict;
  end if;

  if conflict then
    raise exception 'That code is already reserved. Choose another.'
      using errcode = '23505', detail = 'CODE_TAKEN';
  end if;

  return new;
end;
$$;

drop trigger if exists shares_code_namespace on public.shares;
create trigger shares_code_namespace
  before insert or update of code on public.shares
  for each row execute function public.enforce_code_namespace();

drop trigger if exists custom_codes_code_namespace on public.custom_codes;
create trigger custom_codes_code_namespace
  before insert or update of code on public.custom_codes
  for each row execute function public.enforce_code_namespace();

drop trigger if exists dropboxes_code_namespace on public.dropboxes;
create trigger dropboxes_code_namespace
  before insert or update of code on public.dropboxes
  for each row execute function public.enforce_code_namespace();

-- ----------------------------------------------------------------------------
-- updated_at helpers
-- ----------------------------------------------------------------------------

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function public.touch_updated_at();

drop trigger if exists dropboxes_touch_updated_at on public.dropboxes;
create trigger dropboxes_touch_updated_at
  before update on public.dropboxes
  for each row execute function public.touch_updated_at();

drop trigger if exists shares_touch_updated_at on public.shares;
create trigger shares_touch_updated_at
  before update on public.shares
  for each row execute function public.touch_updated_at();

drop trigger if exists custom_codes_touch_updated_at on public.custom_codes;
create trigger custom_codes_touch_updated_at
  before update on public.custom_codes
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- Queue file blobs whenever a share row is removed. The cleanup Edge Function
-- drains this queue with the service-role key.
-- ----------------------------------------------------------------------------

create or replace function public.queue_share_storage_cleanup()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.file_path is not null and char_length(old.file_path) > 0 then
    insert into public.storage_cleanup (bucket_id, object_path, reason)
    values ('share-files', old.file_path, case when old.one_time then 'one-time-share' else 'share-deleted' end)
    on conflict (bucket_id, object_path) do update
      set processed_at = null,
          reason = excluded.reason,
          attempts = 0;
  end if;
  return old;
end;
$$;

drop trigger if exists shares_queue_storage_cleanup on public.shares;
create trigger shares_queue_storage_cleanup
  before delete on public.shares
  for each row execute function public.queue_share_storage_cleanup();

-- ----------------------------------------------------------------------------
-- Scheduled cleanup. Returns the number of share rows removed.
--   * any share past expires_at
--   * one-time shares claimed more than 24 hours ago
--   * unfinished uploads older than 1 hour
-- The delete trigger queues storage objects; `cleanup-expired` drains the queue.
-- ----------------------------------------------------------------------------

create or replace function public.cleanup_expired_shares()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  removed integer := 0;
begin
  with doomed as (
    select id
    from public.shares
    where (expires_at is not null and expires_at < now())
       or (one_time and claimed_at is not null and claimed_at < now() - interval '24 hours')
       or (ready = false and created_at < now() - interval '1 hour')
    order by created_at
    limit 2000
  ),
  deleted as (
    delete from public.shares s
    using doomed d
    where s.id = d.id
    returning 1
  )
  select count(*) into removed from deleted;

  delete from public.claim_attempts where created_at < now() - interval '7 days';
  delete from public.share_creation_attempts where created_at < now() - interval '7 days';
  delete from public.storage_cleanup
    where processed_at is not null and processed_at < now() - interval '30 days';

  return removed;
end;
$$;

revoke all on function public.cleanup_expired_shares() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- Public RPC used by receive.html?drop=CODE before an upload starts.
-- It exposes only the organisation name and whether uploads are accepted.
-- ----------------------------------------------------------------------------

create or replace function public.get_dropbox_public(p_code text)
returns table (name text, active boolean, accepts_uploads boolean)
language sql
stable
security definer
set search_path = public
as $$
  select
    d.name,
    d.active,
    (d.active and (d.expires_at is null or d.expires_at > now())) as accepts_uploads
  from public.dropboxes d
  where d.code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
  limit 1;
$$;

revoke all on function public.get_dropbox_public(text) from public;
grant execute on function public.get_dropbox_public(text) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- Row-level security
-- ----------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.shares enable row level security;
alter table public.dropboxes enable row level security;
alter table public.custom_codes enable row level security;
alter table public.purchase_events enable row level security;
alter table public.claim_attempts enable row level security;
alter table public.share_creation_attempts enable row level security;
alter table public.storage_cleanup enable row level security;

drop policy if exists "profiles read own" on public.profiles;
create policy "profiles read own" on public.profiles
  for select to authenticated
  using (auth.uid() = id);

drop policy if exists "profiles update own" on public.profiles;
create policy "profiles update own" on public.profiles
  for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "shares read own" on public.shares;
create policy "shares read own" on public.shares
  for select to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "shares delete own" on public.shares;
create policy "shares delete own" on public.shares
  for delete to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "dropboxes read own" on public.dropboxes;
create policy "dropboxes read own" on public.dropboxes
  for select to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "dropboxes update own" on public.dropboxes;
create policy "dropboxes update own" on public.dropboxes
  for update to authenticated
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

drop policy if exists "dropboxes delete own" on public.dropboxes;
create policy "dropboxes delete own" on public.dropboxes
  for delete to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "custom codes read own" on public.custom_codes;
create policy "custom codes read own" on public.custom_codes
  for select to authenticated
  using (auth.uid() = user_id);

-- The ticker is intentionally public. Only sanitised fields are selected.
drop policy if exists "purchase events public read" on public.purchase_events;
create policy "purchase events public read" on public.purchase_events
  for select to anon, authenticated
  using (true);

-- No policies are created for claim_attempts, share_creation_attempts or
-- storage_cleanup: only the service-role Edge Functions may touch them.

-- ----------------------------------------------------------------------------
-- Explicit grants (RLS still applies)
-- ----------------------------------------------------------------------------

grant usage on schema public to anon, authenticated;

revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

revoke all on public.shares from anon, authenticated;
grant select, delete on public.shares to authenticated;

revoke all on public.dropboxes from anon, authenticated;
grant select, delete on public.dropboxes to authenticated;
grant update (active) on public.dropboxes to authenticated;

revoke all on public.custom_codes from anon, authenticated;
grant select on public.custom_codes to authenticated;

revoke all on public.purchase_events from anon, authenticated;
grant select on public.purchase_events to anon, authenticated;

revoke all on public.claim_attempts from anon, authenticated;
revoke all on public.share_creation_attempts from anon, authenticated;
revoke all on public.storage_cleanup from anon, authenticated;

-- ----------------------------------------------------------------------------
-- Private storage bucket
-- ----------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('share-files', 'share-files', false, 52428800, null)
on conflict (id) do update
  set public = false,
      file_size_limit = 52428800;

drop policy if exists "tshare owners read own files" on storage.objects;
create policy "tshare owners read own files" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'share-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Deliberately no INSERT/UPDATE/DELETE storage policies: uploads happen through
-- short-lived signed upload URLs and removals through the service role.

-- ----------------------------------------------------------------------------
-- Realtime
-- ----------------------------------------------------------------------------

alter table public.shares replica identity full;
alter table public.dropboxes replica identity full;
alter table public.purchase_events replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.shares;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.dropboxes;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.purchase_events;
    exception when duplicate_object then null;
    end;
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- pg_cron schedule (safe to re-run). Enable pg_cron first in Database →
-- Extensions. The Edge Function drain of storage_cleanup is scheduled in the
-- deployment docs, because it needs the project URL and service-role key.
-- ----------------------------------------------------------------------------

do $$
declare
  job record;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    for job in select jobid from cron.job where jobname = 'tshare-cleanup-expired' loop
      perform cron.unschedule(job.jobid);
    end loop;
    perform cron.schedule(
      'tshare-cleanup-expired',
      '*/15 * * * *',
      $cron$select public.cleanup_expired_shares();$cron$
    );
  end if;
end;
$$;

comment on table public.shares is
  'Temporary shares. Recipients never read this table directly; the claim-share Edge Function verifies access and issues short-lived signed URLs.';
comment on column public.shares.password_hash is
  'PBKDF2-SHA-256 (210k iterations) hash produced by Web Crypto in the create-share Edge Function.';
comment on table public.storage_cleanup is
  'Private storage blob deletion queue. Draining requires the service-role key and is performed by the cleanup-expired Edge Function.';
