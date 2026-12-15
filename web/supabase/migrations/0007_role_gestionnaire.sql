-- Rôle « gestionnaire » (demande de Jérémy, 15 décembre 2026) :
-- tout ce que fait l'éditeur, plus la gestion des comptes (créer, supprimer, changer les rôles),
-- SAUF les super-admins : un gestionnaire ne peut ni nommer un super-admin, ni modifier ou supprimer un compte super-admin.

alter table public.profils drop constraint if exists profils_role_check;
alter table public.profils add constraint profils_role_check
  check (role in ('super_admin', 'gestionnaire', 'editeur', 'lecteur'));

-- Le gestionnaire peut tout éditer, comme l'éditeur
create or replace function public.peut_editer() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profils where id = auth.uid() and role in ('editeur', 'gestionnaire', 'super_admin'))
$$;

create or replace function public.est_gestionnaire() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profils where id = auth.uid() and role = 'gestionnaire')
$$;

-- Comptes : le gestionnaire gère les profils qui ne sont pas super-admin, et ne peut nommer personne super-admin
drop policy if exists profils_gestionnaire on public.profils;
create policy profils_gestionnaire on public.profils for all to authenticated
  using (public.est_gestionnaire() and role <> 'super_admin')
  with check (public.est_gestionnaire() and role <> 'super_admin');
