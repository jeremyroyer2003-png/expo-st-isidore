-- Page « Équipe » (demande de Jérémy, 15 décembre 2026) :
-- 1. au plus 3 gestionnaires (pour qu'on ne puisse pas tous se retirer les accès les uns aux autres);
-- 2. les responsabilités par section sont décidées par les gestionnaires et le super-admin (plus par les éditeurs).

create or replace function public.limiter_gestionnaires() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role = 'gestionnaire' and (tg_op = 'INSERT' or old.role is distinct from 'gestionnaire') then
    if (select count(*) from public.profils where role = 'gestionnaire' and id <> new.id) >= 3 then
      raise exception 'Il y a déjà 3 gestionnaires : retirez ce rôle à quelqu''un avant d''en nommer un autre.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists t_limiter_gestionnaires on public.profils;
create trigger t_limiter_gestionnaires before insert or update of role on public.profils
  for each row execute function public.limiter_gestionnaires();

create or replace function public.peut_gerer_equipe() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profils where id = auth.uid() and role in ('gestionnaire', 'super_admin'))
$$;

drop policy if exists responsables_edition on public.responsables_sections;
create policy responsables_edition on public.responsables_sections for all to authenticated
  using (public.peut_gerer_equipe()) with check (public.peut_gerer_equipe());
