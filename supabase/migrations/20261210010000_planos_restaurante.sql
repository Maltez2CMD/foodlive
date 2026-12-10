alter table public.restaurantes
  add column plano text not null default 'PDV' check (plano in ('CARDAPIO_QR','PDV')),
  add column funcionarios_ativos integer not null default 0 check (funcionarios_ativos>=0);

update public.restaurantes r set funcionarios_ativos=(
  select count(*) from public.usuarios u where u.restaurante_id=r.id and u.ativo and u.perfil<>'PROPRIETARIO'
);

create function foodlive_private.contabilizar_vagas() returns trigger
language plpgsql security definer set search_path='' as $$
declare anterior uuid; atual uuid;
begin
  if tg_op<>'INSERT' and old.ativo and old.perfil<>'PROPRIETARIO' then anterior:=old.restaurante_id; end if;
  if tg_op<>'DELETE' and new.ativo and new.perfil<>'PROPRIETARIO' then atual:=new.restaurante_id; end if;
  if anterior is not distinct from atual then return null; end if;
  if anterior is not null then
    update public.restaurantes set funcionarios_ativos=funcionarios_ativos-1 where id=anterior;
  end if;
  if atual is not null then
    update public.restaurantes set funcionarios_ativos=funcionarios_ativos+1
    where id=atual and plano='PDV' and funcionarios_ativos<10;
    if not found then raise exception 'O plano atual não possui vagas de funcionário disponíveis'; end if;
  end if;
  return null;
end $$;

create trigger contabilizar_vagas after insert or update or delete on public.usuarios
for each row execute function foodlive_private.contabilizar_vagas();

create or replace function public.identidade()
returns table(id uuid, restaurante_id uuid, perfil public.perfil)
language sql stable security definer set search_path='' as $$
  select u.id,u.restaurante_id,u.perfil
  from public.usuarios u left join public.restaurantes r on r.id=u.restaurante_id
  where u.id=auth.uid() and u.ativo and not u.exigir_troca_senha
    and case when u.perfil='SUPER_ADMIN' then (select auth.jwt()->>'aal')='aal2'
      else r.ativo and (r.plano='PDV' or u.perfil='PROPRIETARIO') end
$$;

create or replace function public.estado_acesso() returns text
language sql stable security definer set search_path='' as $$
  select coalesce((select case
    when not u.ativo then 'INATIVO'
    when u.perfil='SUPER_ADMIN' and (select auth.jwt()->>'aal') is distinct from 'aal2' then 'MFA_OBRIGATORIO'
    when not r.ativo then 'SUSPENSO'
    when r.plano='CARDAPIO_QR' and u.perfil<>'PROPRIETARIO' then 'PLANO_SEM_PDV'
    else 'ATIVO' end
    from public.usuarios u left join public.restaurantes r on r.id=u.restaurante_id
    where u.id=auth.uid()),'SEM_PERFIL')
$$;

create function public.plataforma_alterar_plano(p_restaurante uuid,p_plano text) returns void
language plpgsql security definer set search_path='' as $$
declare anterior text;
begin
  if not public.plataforma_admin_ok() then raise exception 'Acesso exclusivo do Super-admin'; end if;
  if coalesce(p_plano,'') not in ('CARDAPIO_QR','PDV') then raise exception 'Plano inválido'; end if;
  select plano into anterior from public.restaurantes where id=p_restaurante for update;
  if not found then raise exception 'Restaurante indisponível'; end if;
  if anterior=p_plano then return; end if;
  update public.restaurantes set plano=p_plano where id=p_restaurante;
  insert into public.auditoria(restaurante_id,usuario_id,tabela,acao,registro)
    values(p_restaurante,auth.uid(),'restaurantes','ALTERAR_PLANO',jsonb_build_object('anterior',anterior,'plano',p_plano));
end $$;
revoke all on function public.plataforma_alterar_plano(uuid,text) from public,anon;
grant execute on function public.plataforma_alterar_plano(uuid,text) to authenticated;

create function foodlive_private.exigir_pdv() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.restaurantes where id=new.restaurante_id and ativo and plano='PDV' for share;
  if not found then raise exception 'Esta operação requer o plano FoodLive PDV'; end if;
  return new;
end $$;

do $$
declare tabela text;
begin
  foreach tabela in array array['atendimentos','atendimentos_garcons','pedidos','pedido_itens','caixas','pagamentos_comanda','movimentos_caixa','tentativas_impressao'] loop
    execute format('create trigger exigir_pdv before insert or update on public.%I for each row execute function foodlive_private.exigir_pdv()',tabela);
  end loop;
end $$;
