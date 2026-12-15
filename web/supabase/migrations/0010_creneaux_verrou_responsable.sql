-- Créneau verrouillé : qui en est responsable et qui l'a fait. La description va dans « note ».
alter table public.creneaux_salle
  add column if not exists responsable_id uuid references public.profils (id) on delete set null,
  add column if not exists verrouille_par uuid references public.profils (id) on delete set null;

-- Les descriptions et les responsables sont internes : le public (anon) ne lit que les colonnes utiles au calendrier.
revoke select on public.creneaux_salle from anon;
grant select (id, salle_id, debut, fin, statut, retenu_jusqua, prix_cents, cree_le) on public.creneaux_salle to anon;
revoke select on public.dates_verrouillees from anon;
grant select (id, jour, salle_id) on public.dates_verrouillees to anon;
