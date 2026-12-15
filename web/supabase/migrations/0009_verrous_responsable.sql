-- Dates verrouillées : qui en est responsable et qui l'a fait.
-- La description reste dans la colonne « raison » (facultative).
alter table public.dates_verrouillees
  add column if not exists responsable_id uuid references public.profils (id) on delete set null,
  add column if not exists cree_par uuid references public.profils (id) on delete set null;
