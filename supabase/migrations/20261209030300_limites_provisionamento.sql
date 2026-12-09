create schema if not exists foodlive_private;
revoke all on schema foodlive_private from public,anon,authenticated;

create table foodlive_private.provisionamento_limites (
  usuario_id uuid primary key references auth.users(id) on delete cascade,
  janela timestamptz not null,
  tentativas integer not null check (tentativas between 1 and 30)
);
alter table foodlive_private.provisionamento_limites enable row level security;

create function public.limitar_provisionamento() returns boolean
language plpgsql security definer set search_path='' as $$
declare atual timestamptz:=clock_timestamp();
begin
  if not exists(select 1 from public.identidade() where perfil in ('PROPRIETARIO','GERENTE','SUPER_ADMIN')) then
    return false;
  end if;
  insert into foodlive_private.provisionamento_limites as limite(usuario_id,janela,tentativas)
    values(auth.uid(),atual,1)
  on conflict(usuario_id) do update
    set janela=case when limite.janela<=atual-interval '1 hour' then atual else limite.janela end,
        tentativas=case when limite.janela<=atual-interval '1 hour' then 1 else limite.tentativas+1 end
    where limite.janela<=atual-interval '1 hour' or limite.tentativas<30;
  return found;
end $$;
revoke all on function public.limitar_provisionamento() from public,anon;
grant execute on function public.limitar_provisionamento() to authenticated;
