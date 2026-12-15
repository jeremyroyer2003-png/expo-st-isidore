-- Avis aux responsables (point 33) : chaque section de l'admin a ses responsables, avertis par une
-- notification sur leur cellulaire (l'admin installée comme application), sans service de courriel.

-- Qui s'occupe de quelle section
create table if not exists public.responsables_sections (
  section text not null check (section in ('kiosques', 'remisage', 'location', 'danse', 'messages', 'photos')),
  profil_id uuid not null references public.profils (id) on delete cascade,
  primary key (section, profil_id)
);

-- Les appareils (cellulaire, ordi) où chaque admin a accepté les notifications
create table if not exists public.abonnements_push (
  id uuid primary key default gen_random_uuid(),
  profil_id uuid not null references public.profils (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  appareil text not null default '',
  cree_le timestamptz not null default now()
);

alter table public.responsables_sections enable row level security;
alter table public.abonnements_push enable row level security;

-- Responsables : tout admin peut lire; les éditeurs et super-admins décident qui fait quoi
drop policy if exists responsables_lecture on public.responsables_sections;
create policy responsables_lecture on public.responsables_sections for select to authenticated using (public.est_admin());
drop policy if exists responsables_edition on public.responsables_sections;
create policy responsables_edition on public.responsables_sections for all to authenticated
  using (public.peut_editer()) with check (public.peut_editer());

-- Appareils : chaque admin gère seulement les siens (l'envoi des avis passe par le serveur)
drop policy if exists abonnements_les_miens on public.abonnements_push;
create policy abonnements_les_miens on public.abonnements_push for all to authenticated
  using (profil_id = auth.uid()) with check (profil_id = auth.uid() and public.est_admin());
