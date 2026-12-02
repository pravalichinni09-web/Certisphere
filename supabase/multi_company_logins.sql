-- One email for several companies (run once in Supabase → SQL Editor → Run)
-- A client login (Auditee / Client Coordinator) can be linked to more than one
-- company. client_id = the company it is working on now; client_ids = all of them.
alter table public.profiles add column if not exists client_ids bigint[] not null default '{}';
update public.profiles
   set client_ids = array[client_id]
 where client_id is not null and (client_ids is null or client_ids = '{}');
select email, role, client_id, client_ids from public.profiles where client_id is not null order by email;
