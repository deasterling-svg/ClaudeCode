-- Access-rule tests. Run with: npm run test:db  (needs DATABASE_URL to an empty Postgres database)
\set ON_ERROR_STOP on
set client_min_messages = warning;

create function pg_temp.login(uid text, mail text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', uid, false), set_config('request.jwt.claim.email', mail, false);
$$;
create function pg_temp.must_fail(stmt text, label text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    raise notice 'ok (blocked): %', label;
    return;
  end;
  raise exception 'FAIL: % was allowed', label;
end $$;
create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin
  if not cond then raise exception 'FAIL: %', label; end if;
  raise notice 'ok: %', label;
end $$;

insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a', 'alice@sparky.test'),
  ('00000000-0000-0000-0000-00000000000b', 'bob@volt.test'),
  ('00000000-0000-0000-0000-00000000000c', 'carl@sparky.test'),
  ('00000000-0000-0000-0000-00000000000f', 'fred@sparky.test');

set role authenticated;

-- Alice and Bob each sign up their own company
select pg_temp.login('00000000-0000-0000-0000-00000000000a', 'alice@sparky.test');
select public.create_company('Sparky Electric', 'Alice') as alice_company \gset
select pg_temp.check(public.is_office(), 'Alice is office admin');
select pg_temp.check((select count(*) from skill_levels) = 5, 'default skill levels created');
select pg_temp.must_fail($$select public.create_company('Second co', 'Alice')$$, 'second company for same login');

select pg_temp.login('00000000-0000-0000-0000-00000000000b', 'bob@volt.test');
select public.create_company('Volt Bros', 'Bob') as bob_company \gset

-- Alice sets up crew, project, assignments
select pg_temp.login('00000000-0000-0000-0000-00000000000a', 'alice@sparky.test');
select id as jw from skill_levels where name = 'Journeyman' \gset
select id as fm from skill_levels where name = 'Foreman' \gset
select id as pto from availability_types where name = 'PTO / Vacation' \gset
insert into people (id, company_id, name, skill_id, role, email, start_date) values
  ('10000000-0000-0000-0000-00000000000c', :'alice_company', 'Carl', :'jw', 'crew', 'Carl@Sparky.test', '2024-01-01'),
  ('10000000-0000-0000-0000-00000000000d', :'alice_company', 'Dan', :'jw', 'crew', 'dan@sparky.test', '2024-01-01'),
  ('10000000-0000-0000-0000-00000000000f', :'alice_company', 'Fred', :'fm', 'foreman', 'fred@sparky.test', '2024-01-01');
insert into projects (id, company_id, name, status) values ('20000000-0000-0000-0000-000000000001', :'alice_company', 'Hospital', 'awarded');
insert into phases (id, company_id, project_id, name, start_date, end_date) values
  ('30000000-0000-0000-0000-000000000001', :'alice_company', '20000000-0000-0000-0000-000000000001', 'Rough', '2027-01-04', '2027-03-26');
insert into phase_hours (company_id, phase_id, skill_id, hours) values (:'alice_company', '30000000-0000-0000-0000-000000000001', :'jw', 2000);
insert into assignments (company_id, person_id, project_id, start_date, end_date) values
  (:'alice_company', '10000000-0000-0000-0000-00000000000c', '20000000-0000-0000-0000-000000000001', '2027-01-04', '2027-02-26'),
  (:'alice_company', '10000000-0000-0000-0000-00000000000d', '20000000-0000-0000-0000-000000000001', '2027-01-04', '2027-02-26');
insert into availability (company_id, person_id, type_id, start_date, end_date, status) values
  (:'alice_company', '10000000-0000-0000-0000-00000000000d', :'pto', '2027-02-01', '2027-02-05', 'approved');
select pg_temp.must_fail(format($$insert into assignments (company_id, person_id, project_id, start_date, end_date) values (%L, '10000000-0000-0000-0000-00000000000c', '20000000-0000-0000-0000-000000000001', '2027-03-01', '2027-02-01')$$, :'alice_company'), 'assignment ending before it starts');

-- Bob cannot see or touch Sparky's data
select pg_temp.login('00000000-0000-0000-0000-00000000000b', 'bob@volt.test');
select pg_temp.check((select count(*) from people) = 1, 'Bob sees only his own company''s people');
select pg_temp.check((select count(*) from projects) = 0, 'Bob sees no Sparky projects');
select pg_temp.check((select count(*) from companies) = 1, 'Bob sees only his company');
select pg_temp.must_fail(format($$insert into projects (company_id, name) values (%L, 'Sneaky')$$, :'alice_company'), 'Bob inserting into Sparky');
update projects set name = 'Hacked' where id = '20000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.check((select name from projects where id = '20000000-0000-0000-0000-000000000001') = 'Hospital', 'Bob update had no effect');
set role authenticated;

-- Carl (crew) signs in for the first time: linked by email (case-insensitive)
select pg_temp.login('00000000-0000-0000-0000-00000000000c', 'carl@sparky.test');
select pg_temp.check((select count(*) from people) = 0, 'unlinked user sees nothing');
select pg_temp.check(public.claim_person() = '10000000-0000-0000-0000-00000000000c', 'Carl claims his person record');
select pg_temp.check(not public.is_office(), 'Carl is not office');
select pg_temp.check((select count(*) from projects) = 1, 'Carl sees company projects');
select pg_temp.check((select count(*) from assignments) = 1, 'Carl sees only his own assignment');
select pg_temp.check((select count(*) from availability) = 0, 'Carl cannot see Dan''s time off');
select pg_temp.must_fail(format($$insert into assignments (company_id, person_id, project_id, start_date, end_date) values (%L, '10000000-0000-0000-0000-00000000000c', '20000000-0000-0000-0000-000000000001', '2027-01-04', '2027-01-08')$$, :'alice_company'), 'Carl creating an assignment');
update people set role = 'admin' where id = '10000000-0000-0000-0000-00000000000c';
select pg_temp.check(not public.is_office(), 'Carl cannot promote himself');
insert into availability (company_id, person_id, type_id, start_date, end_date, status)
  values (:'alice_company', '10000000-0000-0000-0000-00000000000c', :'pto', '2027-02-08', '2027-02-12', 'approved');
select pg_temp.check((select status from availability) = 'pending', 'Carl''s PTO request is forced to pending');
select pg_temp.must_fail(format($$insert into availability (company_id, person_id, type_id, start_date, end_date) values (%L, '10000000-0000-0000-0000-00000000000d', %L, '2027-02-08', '2027-02-12')$$, :'alice_company', :'pto'), 'Carl requesting time off for Dan');
update availability set status = 'approved';
select pg_temp.check((select status from availability) = 'pending', 'Carl cannot approve his own request');
select pg_temp.check((select count(*) from audit_log) = 0, 'Carl cannot read the audit log');
delete from availability;
select pg_temp.check((select count(*) from availability) = 0, 'Carl can cancel his pending request');
insert into availability (company_id, person_id, type_id, start_date, end_date)
  values (:'alice_company', '10000000-0000-0000-0000-00000000000c', :'pto', '2027-03-01', '2027-03-05');

-- Fred (foreman) reads the whole schedule but cannot change it
select pg_temp.login('00000000-0000-0000-0000-00000000000f', 'fred@sparky.test');
select public.claim_person();
select pg_temp.check((select count(*) from assignments) = 2, 'Foreman sees all assignments');
select pg_temp.check((select count(*) from availability) = 2, 'Foreman sees crew time off');
delete from assignments;
select pg_temp.check((select count(*) from assignments) = 2, 'Foreman cannot delete assignments');

-- Alice approves Carl's request; the audit log recorded everything
select pg_temp.login('00000000-0000-0000-0000-00000000000a', 'alice@sparky.test');
update availability set status = 'approved' where person_id = '10000000-0000-0000-0000-00000000000c';
select pg_temp.check((select count(*) from availability where status = 'approved') = 2, 'Office approves requests');
select pg_temp.check((select count(*) from audit_log where table_name = 'availability' and person_name = 'Carl') >= 2, 'audit log names who made changes');
select pg_temp.check((select count(*) from audit_log where company_id <> :'alice_company') = 0, 'audit log only shows own company');

reset role;
\echo 'ALL DATABASE TESTS PASSED'
