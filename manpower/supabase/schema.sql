-- CrewCast multi-tenant schema for Supabase (Postgres + Auth). Not used by the v1 preview yet,
-- which stores data in the browser. Each electrical subcontractor is a company; row-level security
-- keeps every company's data private and limits crew members to their own records.

create table companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  hours_per_day numeric not null default 8,
  work_days int[] not null default '{1,2,3,4,5}',
  surplus_threshold int not null default 20,
  created_at timestamptz not null default now()
);

create table skill_levels (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  name text not null,
  sort_order int not null
);

create table availability_types (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  name text not null,
  color text not null default '#84b9f3',
  reduces_capacity boolean not null default true,
  requires_approval boolean not null default true
);

create table crews (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  name text not null,
  foreman_id uuid
);

create type app_role as enum ('admin', 'pm', 'foreman', 'crew');

create table people (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  user_id uuid references auth.users, -- set when the person accepts their invite
  name text not null,
  skill_id uuid not null references skill_levels,
  crew_id uuid references crews on delete set null,
  role app_role not null default 'crew',
  phone text,
  email text,
  start_date date not null,
  end_date date,
  planned boolean not null default false
);
alter table crews add foreign key (foreman_id) references people on delete set null;

create type project_status as enum ('awarded', 'pipeline', 'scenario', 'complete');

create table projects (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  name text not null,
  gc text,
  number text,
  location text,
  status project_status not null default 'pipeline',
  win_probability int not null default 100 check (win_probability between 0 and 100),
  color text not null default '#257de0'
);

create table phases (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects on delete cascade,
  name text not null,
  cost_code text,
  start_date date not null,
  end_date date not null
);

create table phase_hours (
  phase_id uuid not null references phases on delete cascade,
  skill_id uuid not null references skill_levels on delete cascade,
  hours numeric not null default 0,
  primary key (phase_id, skill_id)
);

create table tasks (
  id uuid primary key default gen_random_uuid(),
  phase_id uuid not null references phases on delete cascade,
  name text not null,
  start_date date not null,
  end_date date not null
);

create table assignments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  person_id uuid not null references people on delete cascade,
  project_id uuid not null references projects on delete cascade,
  phase_id uuid references phases on delete set null,
  start_date date not null,
  end_date date not null,
  allocation int not null default 100 check (allocation between 1 and 100)
);

create type request_status as enum ('approved', 'pending', 'denied');

create table availability (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  person_id uuid not null references people on delete cascade,
  type_id uuid not null references availability_types,
  start_date date not null,
  end_date date not null,
  status request_status not null default 'pending',
  note text
);

-- Helpers: the signed-in user's company, person and role.
create function my_company() returns uuid language sql stable security definer as
  $$ select company_id from people where user_id = auth.uid() limit 1 $$;
create function my_person() returns uuid language sql stable security definer as
  $$ select id from people where user_id = auth.uid() limit 1 $$;
create function is_office() returns boolean language sql stable security definer as
  $$ select exists(select 1 from people where user_id = auth.uid() and role in ('admin', 'pm')) $$;

-- Row-level security: office staff manage everything in their company; crew read their company's
-- projects and their own assignments, and manage only their own time-off requests.
do $$
declare t text;
begin
  foreach t in array array['skill_levels','availability_types','crews','people','projects','assignments','availability'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy office_all on %I for all using (company_id = my_company() and is_office()) with check (company_id = my_company() and is_office())', t);
  end loop;
end $$;
alter table companies enable row level security;
alter table phases enable row level security;
alter table phase_hours enable row level security;
alter table tasks enable row level security;

create policy company_read on companies for select using (id = my_company());
create policy company_admin on companies for update using (id = my_company() and is_office());
create policy read_company on skill_levels for select using (company_id = my_company());
create policy read_company on availability_types for select using (company_id = my_company());
create policy read_company on crews for select using (company_id = my_company());
create policy read_company on people for select using (company_id = my_company());
create policy read_company on projects for select using (company_id = my_company());
create policy own_assignments on assignments for select using (person_id = my_person());
create policy own_requests on availability for select using (person_id = my_person());
create policy request_time_off on availability for insert with check (person_id = my_person() and company_id = my_company());
create policy cancel_pending on availability for delete using (person_id = my_person() and status = 'pending');

create policy phases_rw on phases for all
  using (exists (select 1 from projects p where p.id = project_id and p.company_id = my_company()))
  with check (is_office() and exists (select 1 from projects p where p.id = project_id and p.company_id = my_company()));
create policy hours_rw on phase_hours for all
  using (exists (select 1 from phases ph join projects p on p.id = ph.project_id where ph.id = phase_id and p.company_id = my_company()))
  with check (is_office());
create policy tasks_rw on tasks for all
  using (exists (select 1 from phases ph join projects p on p.id = ph.project_id where ph.id = phase_id and p.company_id = my_company()))
  with check (is_office());
