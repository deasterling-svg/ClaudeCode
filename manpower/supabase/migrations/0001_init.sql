-- CrewCast database: multi-tenant (one company per electrical subcontractor), row-level security on every table.
-- Run once in the Supabase SQL editor (or `supabase db push`). Safe to read top to bottom:
--   1. tables  2. helper functions  3. triggers (audit log, request rules)  4. access rules  5. sign-up functions

-- 1. Tables ---------------------------------------------------------------------------------------

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  hours_per_day numeric not null default 8 check (hours_per_day > 0 and hours_per_day <= 24),
  work_days int[] not null default '{1,2,3,4,5}',
  surplus_threshold int not null default 20 check (surplus_threshold between 0 and 100),
  created_at timestamptz not null default now()
);

create table public.skill_levels (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  name text not null,
  sort_order int not null default 0
);

create table public.availability_types (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  name text not null,
  color text not null default '#84b9f3',
  reduces_capacity boolean not null default true,
  requires_approval boolean not null default true
);

create table public.crews (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  name text not null,
  foreman_id uuid -- a person; no foreign key so crews and people can be saved in any order
);

create type public.app_role as enum ('admin', 'pm', 'foreman', 'crew');

create table public.people (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  user_id uuid unique references auth.users on delete set null, -- linked when they first sign in with this email
  name text not null,
  skill_id uuid not null references public.skill_levels,
  crew_id uuid references public.crews on delete set null,
  role public.app_role not null default 'crew',
  phone text,
  email text,
  start_date date not null,
  end_date date,
  planned boolean not null default false,
  check (end_date is null or end_date >= start_date)
);
create unique index people_company_email on public.people (company_id, lower(email)) where email is not null and email <> '';

create type public.project_status as enum ('awarded', 'pipeline', 'scenario', 'complete');

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  name text not null,
  gc text,
  number text,
  location text,
  status public.project_status not null default 'pipeline',
  win_probability int not null default 100 check (win_probability between 0 and 100),
  color text not null default '#257de0'
);

create table public.phases (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  project_id uuid not null references public.projects on delete cascade,
  name text not null,
  cost_code text,
  start_date date not null,
  end_date date not null
);

create table public.phase_hours (
  company_id uuid not null references public.companies on delete cascade,
  phase_id uuid not null references public.phases on delete cascade,
  skill_id uuid not null references public.skill_levels on delete cascade,
  hours numeric not null default 0 check (hours >= 0),
  primary key (phase_id, skill_id)
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  phase_id uuid not null references public.phases on delete cascade,
  name text not null,
  start_date date not null,
  end_date date not null
);

create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  person_id uuid not null references public.people on delete cascade,
  project_id uuid not null references public.projects on delete cascade,
  phase_id uuid references public.phases on delete set null,
  start_date date not null,
  end_date date not null,
  allocation int not null default 100 check (allocation between 1 and 100),
  check (end_date >= start_date)
);

create type public.request_status as enum ('approved', 'pending', 'denied');

create table public.availability (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  person_id uuid not null references public.people on delete cascade,
  type_id uuid not null references public.availability_types,
  start_date date not null,
  end_date date not null,
  status public.request_status not null default 'pending',
  note text,
  check (end_date >= start_date)
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  company_id uuid not null references public.companies on delete cascade,
  table_name text not null,
  row_id text not null,
  action text not null, -- insert | update | delete
  user_id uuid,
  person_name text,
  old_row jsonb,
  new_row jsonb,
  at timestamptz not null default now()
);

create index on public.people (company_id);
create index on public.assignments (company_id, person_id);
create index on public.assignments (project_id);
create index on public.availability (company_id, person_id);
create index on public.phases (project_id);
create index on public.audit_log (company_id, at desc);

-- 2. Helper functions (who is signed in) ----------------------------------------------------------

create function public.my_company() returns uuid language sql stable security definer set search_path = public as
  $$ select company_id from people where user_id = auth.uid() $$;
create function public.my_person() returns uuid language sql stable security definer set search_path = public as
  $$ select id from people where user_id = auth.uid() $$;
create function public.my_role() returns public.app_role language sql stable security definer set search_path = public as
  $$ select role from people where user_id = auth.uid() $$;
create function public.is_office() returns boolean language sql stable security definer set search_path = public as
  $$ select coalesce((select role in ('admin', 'pm') from people where user_id = auth.uid()), false) $$;
create function public.is_lead() returns boolean language sql stable security definer set search_path = public as
  $$ select coalesce((select role in ('admin', 'pm', 'foreman') from people where user_id = auth.uid()), false) $$;

-- 3. Triggers -------------------------------------------------------------------------------------

-- Every change to schedule data is recorded: who, when, before and after.
create function public.audit() returns trigger language plpgsql security definer set search_path = public as $$
declare r jsonb := to_jsonb(coalesce(new, old));
begin
  insert into audit_log (company_id, table_name, row_id, action, user_id, person_name, old_row, new_row)
  values ((r->>'company_id')::uuid, tg_table_name, r->>'id', lower(tg_op), auth.uid(),
          (select name from people where user_id = auth.uid()),
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;

create trigger audit after insert or update or delete on public.assignments for each row execute function public.audit();
create trigger audit after insert or update or delete on public.availability for each row execute function public.audit();
create trigger audit after insert or update or delete on public.people for each row execute function public.audit();
create trigger audit after insert or update or delete on public.projects for each row execute function public.audit();
create trigger audit after insert or update or delete on public.phases for each row execute function public.audit();

-- Crew requests: status is decided by the availability type, never by the crew member.
create function public.request_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not is_office() then
    new.status := case when (select requires_approval from availability_types where id = new.type_id) then 'pending' else 'approved' end;
  end if;
  return new;
end $$;
create trigger request_rules before insert on public.availability for each row execute function public.request_rules();

-- Nobody but office staff can change roles or links to logins, even on their own record.
create function public.protect_people() returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- allowed: claim_person linking a login to the person record that has the same email
  if old.user_id is null and new.user_id = auth.uid() and lower(new.email) = lower(auth.email())
     and new.role is not distinct from old.role and new.company_id = old.company_id then
    return new;
  end if;
  if auth.uid() is not null and not is_office() and (new.role is distinct from old.role or new.user_id is distinct from old.user_id or new.company_id is distinct from old.company_id) then
    raise exception 'Only office staff can change roles';
  end if;
  return new;
end $$;
create trigger protect_people before update on public.people for each row execute function public.protect_people();

-- 4. Access rules (row-level security) ------------------------------------------------------------
-- Office (admin, pm): read and change everything in their company.
-- Foreman: read everything in their company (schedule, forecast), change nothing but their own requests.
-- Crew: read company reference data, projects and their own schedule; request and cancel their own time off.

alter table public.companies enable row level security;
create policy read_own on public.companies for select using (id = my_company());
create policy office_update on public.companies for update using (id = my_company() and is_office()) with check (id = my_company());

do $$
declare t text;
begin
  foreach t in array array['skill_levels','availability_types','crews','people','projects','phases','phase_hours','tasks','assignments','availability'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy office_write on public.%I for all using (company_id = my_company() and is_office()) with check (company_id = my_company() and is_office())', t);
  end loop;
  foreach t in array array['skill_levels','availability_types','crews','people','projects','phases','phase_hours','tasks'] loop
    execute format('create policy company_read on public.%I for select using (company_id = my_company())', t);
  end loop;
end $$;

create policy lead_read on public.assignments for select using (company_id = my_company() and is_lead());
create policy own_read on public.assignments for select using (person_id = my_person());
create policy lead_read on public.availability for select using (company_id = my_company() and is_lead());
create policy own_read on public.availability for select using (person_id = my_person());
create policy own_request on public.availability for insert with check (person_id = my_person() and company_id = my_company());
create policy own_cancel on public.availability for delete using (person_id = my_person() and status = 'pending');

alter table public.audit_log enable row level security;
create policy office_read on public.audit_log for select using (company_id = my_company() and is_office());

-- 5. Sign-up functions ----------------------------------------------------------------------------

-- A new contractor signs up: creates the company, default skill levels and availability types, and makes them admin.
create function public.create_company(company_name text, your_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid; s uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if exists (select 1 from people where user_id = auth.uid()) then raise exception 'You already belong to a company'; end if;
  insert into companies (name) values (company_name) returning id into c;
  insert into skill_levels (company_id, name, sort_order) values
    (c, 'Apprentice', 1), (c, 'Journeyman', 2), (c, 'Foreman', 3), (c, 'General Foreman', 4), (c, 'Superintendent', 5);
  select id into s from skill_levels where company_id = c and name = 'Superintendent';
  insert into availability_types (company_id, name, color, reduces_capacity, requires_approval) values
    (c, 'PTO / Vacation', '#84b9f3', true, true),
    (c, 'Sick', '#f18a59', true, false),
    (c, 'Training / Cert class', '#9887ef', true, true),
    (c, 'Prefers not to travel', '#c2c2c2', false, false);
  insert into people (company_id, user_id, name, skill_id, role, email, start_date)
  values (c, auth.uid(), your_name, s, 'admin', auth.email(), current_date);
  return c;
end $$;

-- An invited person signs in: link their login to the person record the office created with their email.
create function public.claim_person() returns uuid language plpgsql security definer set search_path = public as $$
declare p uuid;
begin
  if auth.uid() is null or auth.email() is null then return null; end if;
  select id into p from people where user_id = auth.uid();
  if p is not null then return p; end if;
  update people set user_id = auth.uid()
   where id = (select id from people where user_id is null and lower(email) = lower(auth.email()) order by start_date limit 1)
  returning id into p;
  return p;
end $$;

revoke all on function public.create_company(text, text) from public, anon;
revoke all on function public.claim_person() from public, anon;
grant execute on function public.create_company(text, text) to authenticated;
grant execute on function public.claim_person() to authenticated;

-- Live updates: other users' changes appear without refreshing.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.people, public.crews, public.projects, public.phases, public.phase_hours,
      public.tasks, public.assignments, public.availability, public.skill_levels, public.availability_types, public.companies;
  end if;
end $$;
