create or replace function public.identidade()
returns table(id uuid, restaurante_id uuid, perfil public.perfil)
language sql stable security definer set search_path='' as $$
  select u.id,u.restaurante_id,u.perfil
  from public.usuarios u left join public.restaurantes r on r.id=u.restaurante_id
  where u.id=auth.uid() and u.ativo and not u.exigir_troca_senha
    and case when u.perfil='SUPER_ADMIN' then (select auth.jwt()->>'aal')='aal2' else r.ativo end
$$;

create or replace function public.estado_acesso() returns text
language sql stable security definer set search_path='' as $$
  select coalesce((select case
    when not u.ativo then 'INATIVO'
    when u.perfil='SUPER_ADMIN' and (select auth.jwt()->>'aal') is distinct from 'aal2' then 'MFA_OBRIGATORIO'
    when not r.ativo then 'SUSPENSO'
    else 'ATIVO' end
    from public.usuarios u left join public.restaurantes r on r.id=u.restaurante_id
    where u.id=auth.uid()),'SEM_PERFIL')
$$;
