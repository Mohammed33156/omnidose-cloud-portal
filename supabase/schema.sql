-- OmniDose console: database setup.
-- Run once in Supabase → SQL Editor → New query → paste → Run.
-- Safe to run again.

-- 1. Tables ---------------------------------------------------------------

create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    text not null,
  name        text,
  phone       text,
  role        text not null default 'caregiver',
  settings    jsonb not null default '{"timeFormat":"12","sound":true,"fastDemo":false}',
  last_device text,
  created_at  timestamptz not null default now()
);
create unique index if not exists profiles_username_key on public.profiles (lower(username));

create table if not exists public.devices (
  id         text primary key,
  owner_id   uuid not null references auth.users (id) on delete cascade,
  serial     text not null unique,
  data       jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists devices_owner_idx on public.devices (owner_id);

-- One row per "Test the alert chain" run. Written only by the edge function.
create table if not exists public.alert_tests (
  id           uuid primary key default gen_random_uuid(),
  device_id    text not null references public.devices (id) on delete cascade,
  owner_id     uuid not null references auth.users (id) on delete cascade,
  status       text not null default 'waiting',   -- waiting | escalating | escalated | taken | cancelled
  started_at   timestamptz not null default now(),
  due_at       timestamptz not null,
  taken_at     timestamptz,
  escalated_at timestamptz,
  caregiver    jsonb,
  payload      jsonb not null default '{}',
  messages     jsonb not null default '[]'
);
create index if not exists alert_tests_due_idx on public.alert_tests (status, due_at);
create index if not exists alert_tests_device_idx on public.alert_tests (device_id, started_at desc);

-- 2. Row level security: each user sees only their own data ----------------

alter table public.profiles    enable row level security;
alter table public.devices     enable row level security;
alter table public.alert_tests enable row level security;

drop policy if exists "profiles: read own"   on public.profiles;
drop policy if exists "profiles: update own" on public.profiles;
create policy "profiles: read own"   on public.profiles for select using (auth.uid() = id);
create policy "profiles: update own" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "devices: own" on public.devices;
create policy "devices: own" on public.devices for all
  using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

drop policy if exists "alert_tests: read own" on public.alert_tests;
create policy "alert_tests: read own" on public.alert_tests for select using (auth.uid() = owner_id);

-- New Supabase projects no longer grant table access automatically, so grant it explicitly.
grant usage on schema public to authenticated, service_role;
grant all on public.profiles, public.devices, public.alert_tests to service_role;
grant select, update                 on public.profiles    to authenticated;
grant select, insert, update, delete on public.devices     to authenticated;
grant select                         on public.alert_tests to authenticated;

-- 3. Create a profile automatically when someone registers -----------------

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, username, name, phone, role)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'username', ''), split_part(new.email, '@', 1)),
    coalesce(new.raw_user_meta_data ->> 'name', ''),
    coalesce(new.raw_user_meta_data ->> 'phone', ''),
    coalesce(nullif(new.raw_user_meta_data ->> 'role', ''), 'caregiver')
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 4. Log in with a username (e.g. "Asim") instead of an email --------------

create or replace function public.email_for_username(uname text)
returns text language sql stable security definer set search_path = public, auth as $$
  select u.email::text
  from public.profiles p join auth.users u on u.id = p.id
  where lower(p.username) = lower(trim(uname))
  limit 1;
$$;
revoke all on function public.email_for_username(text) from public;
grant execute on function public.email_for_username(text) to anon, authenticated;

-- 5. WhatsApp delivery statuses from Meta's webhook (for troubleshooting) ---

create table if not exists public.wa_status (
  id         text primary key,          -- Meta message id
  status     text,                      -- sent | delivered | read | failed
  recipient  text,
  error      text,
  raw        jsonb,
  updated_at timestamptz not null default now()
);
alter table public.wa_status enable row level security;
grant all on public.wa_status to service_role;
