-- Add the warehouse membership role to existing Supabase deployments.
-- Warehouse members can read organization records; only admins/formulators retain
-- write access through baylab_workspace_action and its existing role checks.
begin;

alter table public.baylab_memberships
  drop constraint if exists baylab_memberships_role_check;
alter table public.baylab_memberships
  add constraint baylab_memberships_role_check
  check (role in ('admin', 'formulator', 'warehouse', 'viewer'));

notify pgrst, 'reload schema';
commit;
