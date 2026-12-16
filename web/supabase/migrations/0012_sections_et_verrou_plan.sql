-- Permissions par section et verrou du plan de remisage (demande de Jérémy, 16 décembre 2026).
--
-- 1. Un éditeur modifie une section seulement :
--      - s'il en est responsable, OU
--      - si aucun ÉDITEUR n'en est responsable (section « libre » : tous les éditeurs, pour l'instant).
--    Gestionnaires et super-admin : tout, toujours (pour remplacer quelqu'un d'absent).
--    Les sections sans responsable possible (prix, programmation, contenu, médias du site…) restent à tous les éditeurs.
-- 2. Plan de remisage : une seule personne le modifie à la fois. Le verrou expire après 1 minute sans activité.
--
-- À exécuter dans Supabase > SQL Editor, après 0011. Peut être exécuté plusieurs fois sans danger.

create or replace function public.peut_editer_section(s text) returns boolean
language sql stable security definer set search_path = public as $$
  select case (select role from public.profils where id = auth.uid())
    when 'super_admin' then true
    when 'gestionnaire' then true
    when 'editeur' then
      exists (select 1 from public.responsables_sections where section = s and profil_id = auth.uid())
      or not exists (
        select 1 from public.responsables_sections r join public.profils p on p.id = r.profil_id
        where r.section = s and p.role = 'editeur')
    else false
  end
$$;

-- Écritures des tables de chaque section (remplace les politiques « peut_editer » de 0001)
do $$
declare
  t text; s text;
  carte text[][] := array[
    ['demandes_kiosque', 'kiosques'], ['emplacements_kiosque', 'kiosques'],
    ['demandes_remisage', 'remisage'],
    ['reservations_salle', 'location'], ['creneaux_salle', 'location'], ['dates_verrouillees', 'location'], ['salles', 'location'],
    ['inscriptions_danse', 'danse'],
    ['messages', 'messages']
  ];
  i int;
begin
  for i in 1 .. array_length(carte, 1) loop
    t := carte[i][1]; s := carte[i][2];
    execute format('drop policy if exists %I on public.%I', t || '_edit_ins', t);
    execute format('drop policy if exists %I on public.%I', t || '_edit_maj', t);
    execute format('drop policy if exists %I on public.%I', t || '_edit_sup', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.peut_editer_section(%L))', t || '_edit_ins', t, s);
    execute format('create policy %I on public.%I for update to authenticated using (public.peut_editer_section(%L)) with check (public.peut_editer_section(%L))', t || '_edit_maj', t, s, s);
    execute format('create policy %I on public.%I for delete to authenticated using (public.peut_editer_section(%L))', t || '_edit_sup', t, s);
  end loop;
end $$;

-- Paiements : la section dépend de ce qui est payé
create or replace function public.section_paiement(objet_type text) returns text
language sql immutable as $$
  select case objet_type when 'kiosque' then 'kiosques' when 'remisage' then 'remisage' when 'salle' then 'location' when 'danse' then 'danse' else '' end
$$;
drop policy if exists paiements_edit_ins on public.paiements;
drop policy if exists paiements_edit_maj on public.paiements;
drop policy if exists paiements_edit_sup on public.paiements;
create policy paiements_edit_ins on public.paiements for insert to authenticated
  with check (public.peut_editer_section(public.section_paiement(objet_type)));
create policy paiements_edit_maj on public.paiements for update to authenticated
  using (public.peut_editer_section(public.section_paiement(objet_type))) with check (public.peut_editer_section(public.section_paiement(objet_type)));
create policy paiements_edit_sup on public.paiements for delete to authenticated
  using (public.peut_editer_section(public.section_paiement(objet_type)));

-- =====================================================================
-- Plan de remisage : section « remisage » + verrou
-- =====================================================================
alter table public.plans_remisage
  add column if not exists verrou_par uuid references public.profils (id) on delete set null,
  add column if not exists verrou_le timestamptz;

drop policy if exists plans_ecriture on public.plans_remisage;
create policy plans_ecriture on public.plans_remisage for all to authenticated
  using (public.peut_editer_section('remisage'))
  with check (public.peut_editer_section('remisage'));

-- Verrou : action = 'etat' | 'prendre' | 'forcer' | 'relacher'.
--   prendre : réussit si personne ne l'a, si c'est déjà moi, ou si l'autre est inactif depuis plus de 60 s.
--   forcer  : gestionnaire ou super-admin seulement.
-- Renvoie { ok, moi, par_nom, depuis } : ok = j'ai la main (ou le verrou est libre pour 'etat').
create or replace function public.verrou_plan(p_nom text, p_action text) returns json
language plpgsql security definer set search_path = public as $$
declare
  v record;
  libre boolean;
  role_moi text := (select role from public.profils where id = auth.uid());
begin
  if role_moi is null then raise exception 'acces refuse'; end if;
  select pl.verrou_par, pl.verrou_le, coalesce(nullif(pr.nom, ''), pr.courriel) as nom
    into v from public.plans_remisage pl left join public.profils pr on pr.id = pl.verrou_par
    where pl.nom = p_nom for update of pl;
  if not found then
    -- Aucun plan enregistré encore : rien à verrouiller, le premier enregistrement crée la ligne
    return json_build_object('ok', true, 'moi', true);
  end if;
  libre := v.verrou_par is null or v.verrou_le < now() - interval '60 seconds';

  if p_action = 'etat' then
    return json_build_object('ok', libre or v.verrou_par = auth.uid(), 'moi', v.verrou_par = auth.uid() and not libre,
      'par_nom', case when libre then null else v.nom end, 'depuis', case when libre then null else v.verrou_le end);
  elsif p_action = 'relacher' then
    update public.plans_remisage set verrou_par = null, verrou_le = null where nom = p_nom and verrou_par = auth.uid();
    return json_build_object('ok', true, 'moi', false);
  elsif p_action in ('prendre', 'forcer') then
    if not public.peut_editer_section('remisage') then
      return json_build_object('ok', false, 'moi', false, 'par_nom', null, 'refus', 'role');
    end if;
    if libre or v.verrou_par = auth.uid() or (p_action = 'forcer' and role_moi in ('gestionnaire', 'super_admin')) then
      update public.plans_remisage set verrou_par = auth.uid(), verrou_le = now() where nom = p_nom;
      return json_build_object('ok', true, 'moi', true);
    end if;
    return json_build_object('ok', false, 'moi', false, 'par_nom', v.nom, 'depuis', v.verrou_le);
  end if;
  raise exception 'action inconnue';
end $$;
revoke all on function public.verrou_plan(text, text) from public, anon;
grant execute on function public.verrou_plan(text, text) to authenticated;
