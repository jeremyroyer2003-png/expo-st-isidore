-- 0015 : billetterie avec codes QR (tire de tracteurs et autres événements payants).
-- Un événement (billetterie) a des séances (ex. vendredi soir, samedi soir) et des catégories de billets
-- (ex. « Adulte · vendredi », « Forfait 2 soirs »). Une catégorie vaut pour UNE séance, ou pour toutes (seance_id vide).
-- Chaque billet a un code QR signé (voir src/lib/billets.ts). À l'entrée, la page Scanner de l'admin
-- barre les billets, même sans Internet, et envoie les entrées dès que le réseau revient.

create table if not exists public.billetteries (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,                       -- ex. « tire-de-tracteurs » : la page publique où le bouton d'achat apparaît
  nom text not null,                               -- ex. « Tire de tracteurs 2027 »
  lieu text not null default '',
  description text not null default '',
  ventes_ouvertes boolean not null default false,
  prefixe text not null default 'B',               -- devant le numéro des billets (ex. T27-0042)
  cree_le timestamptz not null default now()
);

create table if not exists public.seances_billet (
  id uuid primary key default gen_random_uuid(),
  billetterie_id uuid not null references public.billetteries (id) on delete cascade,
  nom text not null,                               -- ex. « Vendredi 16 juillet »
  debut timestamptz not null,
  places integer check (places is null or places > 0),  -- vide : sans limite
  ordre integer not null default 0
);

create table if not exists public.categories_billet (
  id uuid primary key default gen_random_uuid(),
  billetterie_id uuid not null references public.billetteries (id) on delete cascade,
  seance_id uuid references public.seances_billet (id) on delete restrict,   -- vide : toutes les séances (forfait)
  libelle text not null,                           -- ex. « Adulte »
  description text not null default '',
  prix_cents integer not null check (prix_cents >= 0),  -- 0 : gratuit (seulement avec au moins un billet payant)
  actif boolean not null default true,
  ordre integer not null default 0
);

create table if not exists public.commandes_billets (
  id uuid primary key default gen_random_uuid(),
  billetterie_id uuid not null references public.billetteries (id) on delete restrict,
  nom text not null,
  courriel text not null,
  telephone text not null default '',
  montant_cents integer not null check (montant_cents >= 0),
  statut text not null default 'en_paiement' check (statut in ('en_paiement', 'payee', 'expiree', 'remboursee')),
  retenu_jusqua timestamptz,                       -- les places sont gardées jusque-là pendant le paiement
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now()
);
drop trigger if exists t_maj_commandes_billets on public.commandes_billets;
create trigger t_maj_commandes_billets before update on public.commandes_billets
  for each row execute function public.toucher_maj();

create table if not exists public.billets (
  id uuid primary key default gen_random_uuid(),
  commande_id uuid not null references public.commandes_billets (id) on delete cascade,
  categorie_id uuid not null references public.categories_billet (id) on delete restrict,
  numero integer not null,
  statut text not null default 'en_attente' check (statut in ('en_attente', 'valide', 'annule')),
  cree_le timestamptz not null default now()
);
create index if not exists billets_commande on public.billets (commande_id);

-- Entrées : un billet entre une fois par séance (un forfait 2 soirs entre une fois chaque soir)
create table if not exists public.entrees_billet (
  billet_id uuid not null references public.billets (id) on delete cascade,
  seance_id uuid not null references public.seances_billet (id) on delete cascade,
  entre_le timestamptz not null,                   -- heure du scan, prise sur le cellulaire (même hors ligne)
  par_id uuid references public.profils (id) on delete set null,
  appareil text not null default '',
  recu_le timestamptz not null default now(),      -- heure où le serveur l'a reçue
  primary key (billet_id, seance_id)
);

-- ---------- Sécurité ----------
alter table public.billetteries enable row level security;
alter table public.seances_billet enable row level security;
alter table public.categories_billet enable row level security;
alter table public.commandes_billets enable row level security;
alter table public.billets enable row level security;
alter table public.entrees_billet enable row level security;

-- Le public ne lit que l'offre (événement, séances, catégories). Les achats passent par le serveur.
drop policy if exists billetteries_public on public.billetteries;
create policy billetteries_public on public.billetteries for select to anon, authenticated using (true);
drop policy if exists seances_public on public.seances_billet;
create policy seances_public on public.seances_billet for select to anon, authenticated using (true);
drop policy if exists categories_public on public.categories_billet;
create policy categories_public on public.categories_billet for select to anon, authenticated using (true);

-- L'offre se modifie par les éditeurs de la section « billets »
drop policy if exists billetteries_edition on public.billetteries;
create policy billetteries_edition on public.billetteries for all to authenticated
  using (public.peut_editer_section('billets')) with check (public.peut_editer_section('billets'));
drop policy if exists seances_edition on public.seances_billet;
create policy seances_edition on public.seances_billet for all to authenticated
  using (public.peut_editer_section('billets')) with check (public.peut_editer_section('billets'));
drop policy if exists categories_edition on public.categories_billet;
create policy categories_edition on public.categories_billet for all to authenticated
  using (public.peut_editer_section('billets')) with check (public.peut_editer_section('billets'));

-- Commandes et billets : lecture pour tout admin (la porte doit voir la liste); pas d'écriture directe :
-- les changements passent par le serveur (paiement, remboursement) ou les fonctions ci-dessous.
drop policy if exists commandes_lecture on public.commandes_billets;
create policy commandes_lecture on public.commandes_billets for select to authenticated using (public.est_admin());
drop policy if exists billets_lecture on public.billets;
create policy billets_lecture on public.billets for select to authenticated using (public.est_admin());
drop policy if exists entrees_lecture on public.entrees_billet;
create policy entrees_lecture on public.entrees_billet for select to authenticated using (public.est_admin());

-- Paiements et journal acceptent maintenant les billets
alter table public.paiements drop constraint if exists paiements_objet_type_check;
alter table public.paiements add constraint paiements_objet_type_check
  check (objet_type in ('salle', 'kiosque', 'danse', 'remisage', 'billets'));
alter table public.journal drop constraint if exists journal_objet_type_check;
alter table public.journal add constraint journal_objet_type_check
  check (objet_type in ('salle', 'kiosque', 'danse', 'remisage', 'billets'));
alter table public.responsables_sections drop constraint if exists responsables_sections_section_check;
alter table public.responsables_sections add constraint responsables_sections_section_check
  check (section in ('kiosques', 'remisage', 'location', 'danse', 'messages', 'photos', 'billets'));

create or replace function public.section_paiement(objet_type text) returns text
language sql immutable as $$
  select case objet_type when 'kiosque' then 'kiosques' when 'remisage' then 'remisage' when 'salle' then 'location'
    when 'danse' then 'danse' when 'billets' then 'billets' else '' end
$$;

-- ---------- Places restantes par séance ----------
-- Comptent : les billets payés, et ceux d'une commande en cours de paiement pas encore expirée.
-- Un forfait (catégorie sans séance) compte dans chaque séance.
create or replace function public.places_prises(p_seance uuid) returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::integer
    from public.billets b
    join public.categories_billet c on c.id = b.categorie_id
    join public.commandes_billets k on k.id = b.commande_id
    join public.seances_billet s on s.id = p_seance
   where c.billetterie_id = s.billetterie_id
     and (c.seance_id = p_seance or c.seance_id is null)
     and (b.statut = 'valide' or (b.statut = 'en_attente' and k.statut = 'en_paiement' and k.retenu_jusqua > now()))
$$;
grant execute on function public.places_prises(uuid) to anon, authenticated;

-- ---------- Réserver des billets (serveur seulement) ----------
-- p_lignes : [{"categorie": "<uuid>", "quantite": 2}, ...]. Verrouille l'événement le temps de compter :
-- deux personnes qui prennent les dernières places en même temps ne peuvent pas les avoir toutes les deux.
-- Renvoie l'id de la commande, ou lève une erreur lisible (« COMPLET: Vendredi 16 juillet »).
create or replace function public.reserver_billets(
  p_billetterie uuid, p_lignes jsonb, p_nom text, p_courriel text, p_telephone text, p_minutes integer default 35)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_commande uuid;
  v_total integer := 0;
  v_numero integer;
  l record;
  s record;
  v_demandees integer;
begin
  perform 1 from public.billetteries where id = p_billetterie and ventes_ouvertes for update;
  if not found then raise exception 'FERME' using errcode = 'P0001'; end if;

  -- Toutes les catégories doivent être actives et appartenir à cet événement
  for l in select (x->>'categorie')::uuid as categorie, (x->>'quantite')::integer as quantite from jsonb_array_elements(p_lignes) x loop
    if l.quantite < 1 or not exists (select 1 from public.categories_billet c where c.id = l.categorie and c.billetterie_id = p_billetterie and c.actif) then
      raise exception 'CATEGORIE' using errcode = 'P0001';
    end if;
  end loop;

  -- Places : pour chaque séance limitée, déjà prises + demandées (forfaits compris) <= places
  for s in select id, nom, places from public.seances_billet where billetterie_id = p_billetterie and places is not null loop
    select coalesce(sum((x->>'quantite')::integer), 0) into v_demandees
      from jsonb_array_elements(p_lignes) x
      join public.categories_billet c on c.id = (x->>'categorie')::uuid
     where c.seance_id = s.id or c.seance_id is null;
    if v_demandees > 0 and public.places_prises(s.id) + v_demandees > s.places then
      raise exception 'COMPLET: %', s.nom using errcode = 'P0001';
    end if;
  end loop;

  select coalesce(sum(c.prix_cents * (x->>'quantite')::integer), 0) into v_total
    from jsonb_array_elements(p_lignes) x join public.categories_billet c on c.id = (x->>'categorie')::uuid;

  insert into public.commandes_billets (billetterie_id, nom, courriel, telephone, montant_cents, retenu_jusqua)
  values (p_billetterie, p_nom, p_courriel, p_telephone, v_total, now() + make_interval(mins => p_minutes))
  returning id into v_commande;

  select coalesce(max(b.numero), 0) into v_numero
    from public.billets b join public.commandes_billets k on k.id = b.commande_id where k.billetterie_id = p_billetterie;
  for l in select (x->>'categorie')::uuid as categorie, (x->>'quantite')::integer as quantite from jsonb_array_elements(p_lignes) x loop
    for i in 1..l.quantite loop
      v_numero := v_numero + 1;
      insert into public.billets (commande_id, categorie_id, numero) values (v_commande, l.categorie, v_numero);
    end loop;
  end loop;
  return v_commande;
end $$;
revoke all on function public.reserver_billets(uuid, jsonb, text, text, text, integer) from public, anon, authenticated;

-- ---------- Confirmer une commande payée (serveur seulement) ----------
-- Payée à temps : les billets deviennent valides. Payée après l'expiration ET l'événement maintenant complet :
-- renvoie false (le serveur rembourse).
create or replace function public.confirmer_billets(p_commande uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare k record; s record; v_demandees integer;
begin
  select * into k from public.commandes_billets where id = p_commande for update;
  if not found then return false; end if;
  if k.statut = 'payee' then return true; end if;
  if k.statut <> 'en_paiement' or k.retenu_jusqua < now() then
    perform 1 from public.billetteries where id = k.billetterie_id for update;
    for s in select id, places from public.seances_billet where billetterie_id = k.billetterie_id and places is not null loop
      select count(*) into v_demandees from public.billets b join public.categories_billet c on c.id = b.categorie_id
       where b.commande_id = p_commande and (c.seance_id = s.id or c.seance_id is null);
      if v_demandees > 0 and public.places_prises(s.id) + v_demandees > s.places then return false; end if;
    end loop;
  end if;
  update public.commandes_billets set statut = 'payee', retenu_jusqua = null where id = p_commande;
  update public.billets set statut = 'valide' where commande_id = p_commande;
  return true;
end $$;
revoke all on function public.confirmer_billets(uuid) from public, anon, authenticated;

-- ---------- Entrées envoyées par la page Scanner ----------
-- Tout admin (même lecteur) peut faire entrer des billets : c'est le travail de la porte.
-- p_entrees : [{"billet": "<uuid>", "seance": "<uuid>", "le": "<horodatage>", "appareil": "..."}]
-- Renvoie les doublons : billets déjà entrés à cette séance (avec l'heure de la première entrée).
create or replace function public.entrer_billets(p_entrees jsonb)
returns table (billet_id uuid, seance_id uuid, deja_le timestamptz, statut text)
language plpgsql security definer set search_path = public as $$
declare e record; v_statut text; v_deja timestamptz; v_ok boolean;
begin
  if not public.est_admin() then raise exception 'acces refuse'; end if;
  for e in select (x->>'billet')::uuid as billet, (x->>'seance')::uuid as seance,
                  coalesce((x->>'le')::timestamptz, now()) as le, left(coalesce(x->>'appareil', ''), 80) as appareil
             from jsonb_array_elements(p_entrees) x loop
    select b.statut,
           exists (select 1 from public.categories_billet c join public.seances_billet s on s.id = e.seance
                    where c.id = b.categorie_id and c.billetterie_id = s.billetterie_id and (c.seance_id is null or c.seance_id = e.seance))
      into v_statut, v_ok from public.billets b where b.id = e.billet;
    if v_statut is null or not v_ok then
      billet_id := e.billet; seance_id := e.seance; deja_le := null; statut := 'inconnu'; return next; continue;
    end if;
    insert into public.entrees_billet (billet_id, seance_id, entre_le, par_id, appareil)
    values (e.billet, e.seance, e.le, auth.uid(), e.appareil)
    on conflict on constraint entrees_billet_pkey do nothing;
    if not found then
      select x.entre_le into v_deja from public.entrees_billet x where x.billet_id = e.billet and x.seance_id = e.seance;
      billet_id := e.billet; seance_id := e.seance; deja_le := v_deja; statut := 'doublon'; return next;
    elsif v_statut <> 'valide' then
      -- Entré quand même (la porte l'a laissé passer hors ligne), mais signalé
      billet_id := e.billet; seance_id := e.seance; deja_le := null; statut := v_statut; return next;
    end if;
  end loop;
end $$;
revoke all on function public.entrer_billets(jsonb) from public, anon;
grant execute on function public.entrer_billets(jsonb) to authenticated;
