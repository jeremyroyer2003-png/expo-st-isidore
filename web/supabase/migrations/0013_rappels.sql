-- Rappels selon le temps d'attente (demande de Jérémy, 17 décembre 2026).
-- Chaque heure, le serveur cherche les demandes qui attendent trop longtemps et avertit les responsables
-- (puis les gestionnaires si ça traîne encore). Cette table retient ce qui a déjà été rappelé,
-- pour ne jamais envoyer deux fois le même rappel.
--
-- À exécuter dans Supabase > SQL Editor, après 0012. Peut être exécuté plusieurs fois sans danger.

create table if not exists public.rappels_envoyes (
  objet_id uuid not null,
  regle text not null,           -- ex. « remisage-attente-24h »
  envoye_le timestamptz not null default now(),
  primary key (objet_id, regle)
);
alter table public.rappels_envoyes enable row level security;

-- Lecture pour l'équipe (pour afficher « rappel envoyé » plus tard); écriture : serveur seulement (clé service)
drop policy if exists rappels_lecture on public.rappels_envoyes;
create policy rappels_lecture on public.rappels_envoyes for select to authenticated using (public.est_admin());
