-- =============================================================================
-- Pashu Mitra — production database schema (PostgreSQL / Supabase)
-- =============================================================================
-- Run this in the Supabase SQL editor (or `psql -f db/schema.sql`) on a fresh
-- project. Requires the pgcrypto extension for gen_random_uuid().
-- =============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- users
-- ---------------------------------------------------------------------------
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text unique not null,
  role text not null check (role in ('farmer', 'vet', 'admin')),
  disabled boolean not null default false,
  source text not null default 'app' check (source in ('app', 'ivr')),
  password_hash text,
  mfa_enabled boolean not null default false,
  mfa_secret text,
  -- Never store OTPs or passwords in plain text: only a salted hash, and only
  -- briefly (OTPs expire and are deleted after verification).
  created_at timestamptz not null default now()
);

create table if not exists otp_codes (
  phone text primary key,
  salt text,
  otp_hash text not null,          -- salted HMAC-SHA256 hash, never the raw OTP
  expires_at timestamptz not null,
  attempt_count int not null default 0,
  last_sent_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- animals
-- ---------------------------------------------------------------------------
create table if not exists animals (
  id uuid primary key default gen_random_uuid(),
  farmer_id uuid not null references users(id) on delete cascade,
  animal_type text not null check (animal_type in ('cow','buffalo','goat','sheep','pig','poultry')),
  animal_name text,
  age numeric,
  gender text check (gender in ('male','female')),
  pregnancy_status boolean default false,
  milk_production numeric,
  pashu_aadhaar_tag text,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_animals_pashu_aadhaar_tag
  on animals (pashu_aadhaar_tag) where pashu_aadhaar_tag is not null;

-- ---------------------------------------------------------------------------
-- veterinarians (created before disease_reports so FK reference succeeds)
-- ---------------------------------------------------------------------------
create table if not exists veterinarians (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  phone text not null,
  specialization text,
  qualification text,
  license_number text,
  clinic text,
  gov_or_private text check (gov_or_private in ('government','private')),
  address text,
  latitude double precision,
  longitude double precision,
  availability text default 'available' check (availability in ('available','busy','offline')),
  verification_status text not null default 'pending' check (verification_status in ('pending','verified','rejected')),
  verified_by uuid references users(id),
  verified_at timestamptz
);

-- Only verified, active vets appear in the farmer-facing "find a vet" directory.
create or replace view verified_veterinarians as
  select v.*
  from veterinarians v
  join users u on u.id = v.user_id
  where v.verification_status = 'verified'
    and not u.disabled;

-- ---------------------------------------------------------------------------
-- disease_reports
-- ---------------------------------------------------------------------------
create table if not exists disease_reports (
  id uuid primary key default gen_random_uuid(),
  farmer_id uuid not null references users(id) on delete cascade,
  animal_id uuid references animals(id) on delete set null,
  animal_type text not null check (animal_type in ('cow','buffalo','goat','sheep','pig','poultry')),
  symptoms text[] not null default '{}',
  other_symptom_text text default '',
  photo_url text,
  latitude double precision,
  longitude double precision,
  village text,
  district text,
  state text,
  duration text check (duration in ('today','2_3_days','more_than_3_days','more_than_week')),
  risk_level text not null check (risk_level in ('low','moderate','high','critical')),
  disease_prediction text,
  vet_required boolean not null default false,
  precautions text[] not null default '{}',
  pashu_aadhaar_tag text,
  status text not null default 'new' check (status in ('new','under_review','vet_assigned','visited','resolved')),
  source text default 'app' check (source in ('app','ivr')),
  reported_at timestamptz not null default now()
);

create index if not exists idx_reports_location on disease_reports (latitude, longitude);
create index if not exists idx_reports_risk on disease_reports (risk_level);
create index if not exists idx_reports_farmer on disease_reports (farmer_id);
create index if not exists idx_reports_status on disease_reports (status);
create index if not exists idx_reports_reported_at on disease_reports (reported_at desc);

-- Case assignment (§43 "Assigned veterinarian") and status history
alter table disease_reports add column if not exists assigned_vet_id uuid references veterinarians(id) on delete set null;

create table if not exists case_status_history (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references disease_reports(id) on delete cascade,
  status text not null,
  changed_by uuid references users(id),
  changed_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- notifications
-- ---------------------------------------------------------------------------
create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  title text not null,
  message text not null,
  type text,
  created_at timestamptz not null default now(),
  is_read boolean not null default false
);

-- ---------------------------------------------------------------------------
-- disease_alerts (vet/admin authored area alerts, e.g. FMD outbreak warning)
-- ---------------------------------------------------------------------------
create table if not exists disease_alerts (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  disease text not null,
  area text not null,
  symptoms text[] default '{}',
  precautions text[] default '{}',
  avoid text[] default '{}',
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- admins (§39 — a role, never self-registered; created only via a secure
-- server-side script, e.g. create-admin.js, or Supabase dashboard)
-- ---------------------------------------------------------------------------
create table if not exists admins (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text unique not null,
  password_hash text not null,     -- scrypt/bcrypt/argon2 hash — NEVER plain text
  mfa_enabled boolean not null default false,
  mfa_secret text,                    -- TOTP secret, only set when mfa_enabled
  disabled boolean not null default false,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- veterinary_facilities (§13/14 — government vs private coverage map)
-- ---------------------------------------------------------------------------
create table if not exists veterinary_facilities (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  type text not null check (type in ('government','private')),
  address text,
  latitude double precision,
  longitude double precision,
  phone text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- animal_images (§45 — metadata only; the actual file lives in object
-- storage such as Supabase Storage or S3, never as a DB blob/base64 column)
-- ---------------------------------------------------------------------------
create table if not exists animal_images (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references disease_reports(id) on delete cascade,
  storage_path text not null,     -- e.g. 'reports/<case_id>/<filename>' in the storage bucket
  mime_type text,
  file_size bigint,
  uploaded_at timestamptz not null default now(),
  uploaded_by uuid references users(id)
);

-- ---------------------------------------------------------------------------
-- audit_log (§47 — admin + system actions) and security_events (§18/19 —
-- OTP + login events, kept separate so routine login noise doesn't dilute
-- the admin-action audit trail)
-- ---------------------------------------------------------------------------
create table if not exists audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  actor_role text,
  action text not null,
  target_type text,
  target_id text,
  detail jsonb,
  ip_address text,
  created_at timestamptz not null default now()
);

create table if not exists security_events (
  id uuid primary key default gen_random_uuid(),
  identifier text,     -- phone or email attempted
  role text,
  event_type text not null,     -- otp_requested | otp_failed | login_success | admin_mfa_failed | ...
  detail jsonb,
  created_at timestamptz not null default now()
);

-- =============================================================================
-- Row Level Security — enforce "farmer sees only their own reports, verified
-- active vet sees clinical cases, admin sees everything" at the DATABASE layer.
-- =============================================================================
alter table disease_reports enable row level security;
alter table animals enable row level security;
alter table notifications enable row level security;

-- Farmers: full CRUD on their own reports only.
drop policy if exists farmer_own_reports on disease_reports;
create policy farmer_own_reports on disease_reports
  for all
  using (farmer_id = auth.uid())
  with check (farmer_id = auth.uid());

-- Verified active vets only: read all reports and update status.
drop policy if exists vet_read_all_reports on disease_reports;
create policy vet_read_all_reports on disease_reports
  for select
  using (
    exists (
      select 1
      from veterinarians v
      join users u on u.id = v.user_id
      where u.id = auth.uid()
        and u.role = 'vet'
        and not u.disabled
        and v.verification_status = 'verified'
    )
  );

drop policy if exists vet_update_status on disease_reports;
create policy vet_update_status on disease_reports
  for update
  using (
    exists (
      select 1
      from veterinarians v
      join users u on u.id = v.user_id
      where u.id = auth.uid()
        and u.role = 'vet'
        and not u.disabled
        and v.verification_status = 'verified'
    )
  )
  with check (
    exists (
      select 1
      from veterinarians v
      join users u on u.id = v.user_id
      where u.id = auth.uid()
        and u.role = 'vet'
        and not u.disabled
        and v.verification_status = 'verified'
    )
  );

-- Farmers manage only their own animals.
drop policy if exists farmer_own_animals on animals;
create policy farmer_own_animals on animals
  for all
  using (farmer_id = auth.uid())
  with check (farmer_id = auth.uid());

-- Users see only their own notifications.
drop policy if exists own_notifications on notifications;
create policy own_notifications on notifications
  for select
  using (user_id = auth.uid());

-- Active admins bypass the above restrictions entirely.
drop policy if exists admin_full_access_reports on disease_reports;
create policy admin_full_access_reports on disease_reports
  for all
  using (exists (select 1 from admins a where a.id = auth.uid() and not a.disabled));

drop policy if exists admin_full_access_animals on animals;
create policy admin_full_access_animals on animals
  for all
  using (exists (select 1 from admins a where a.id = auth.uid() and not a.disabled));

alter table veterinary_facilities enable row level security;
alter table audit_log enable row level security;
alter table admins enable row level security;

drop policy if exists read_facilities on veterinary_facilities;
create policy read_facilities on veterinary_facilities
  for select
  using (auth.uid() is not null);

drop policy if exists admin_only_facilities on veterinary_facilities;
create policy admin_only_facilities on veterinary_facilities
  for all
  using (exists (select 1 from admins a where a.id = auth.uid() and not a.disabled));

drop policy if exists admin_only_audit_log on audit_log;
create policy admin_only_audit_log on audit_log
  for select
  using (exists (select 1 from admins a where a.id = auth.uid() and not a.disabled));

drop policy if exists admin_self_read on admins;
create policy admin_self_read on admins
  for select
  using (id = auth.uid() and not disabled);
