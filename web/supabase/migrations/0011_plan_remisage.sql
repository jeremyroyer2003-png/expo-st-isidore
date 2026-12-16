-- Plan de remisage : un document par plan (bâtiments + véhicules), partagé par l'équipe.
create table if not exists public.plans_remisage (
  nom text primary key,
  donnees jsonb not null,
  maj_le timestamptz not null default now(),
  maj_par uuid references public.profils (id) on delete set null
);
alter table public.plans_remisage enable row level security;

-- Lecture : toute l'équipe de l'admin. Écriture : éditeurs et plus.
drop policy if exists plans_lecture on public.plans_remisage;
create policy plans_lecture on public.plans_remisage for select to authenticated using (public.est_admin());
drop policy if exists plans_ecriture on public.plans_remisage;
create policy plans_ecriture on public.plans_remisage for all to authenticated
  using (public.role_admin() in ('editeur', 'gestionnaire', 'super_admin'))
  with check (public.role_admin() in ('editeur', 'gestionnaire', 'super_admin'));
