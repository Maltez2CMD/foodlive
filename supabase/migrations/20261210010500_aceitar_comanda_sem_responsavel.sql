create or replace function foodlive_private.notificar_chamada_qr() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.notificacoes(restaurante_id,usuario_id,mesa_id,tipo,criado_em)
  select m.restaurante_id,u.id,m.id,'CHAMADA_MESA',new.chamada_em
  from public.mesas m join public.usuarios u on u.restaurante_id=m.restaurante_id
  left join public.atendimentos a on a.mesa_id=m.id and a.encerrado_em is null
  where m.id=new.mesa_id and u.ativo and not u.exigir_troca_senha and u.perfil='GARCOM'
    and (a.garcom_responsavel_id is null or a.garcom_responsavel_id=u.id);
  return null;
end $$;

create or replace function public.qr_aceitar_chamada(p_mesa uuid,p_chamada_em timestamptz) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid; chamada foodlive_private.chamadas_qr; a public.atendimentos;
begin
  select restaurante_id into rid from public.identidade() where perfil='GARCOM';
  if rid is null then raise exception 'Somente o garçom pode aceitar chamados'; end if;
  perform 1 from public.mesas where id=p_mesa and restaurante_id=rid and ativo and qr_vaga is not null for update;
  if not found then raise exception 'Mesa indisponível'; end if;
  perform 1 from public.restaurantes where id=rid and ativo and plano='PDV' for share;
  if not found then raise exception 'Atendimento indisponível'; end if;
  select * into chamada from foodlive_private.chamadas_qr where mesa_id=p_mesa for update;
  if not found or chamada.chamada_em is distinct from p_chamada_em
    or chamada.chamada_em<=now()-interval '30 minutes' then raise exception 'O chamado não está mais disponível'; end if;
  if chamada.atendida_em is not null then
    if chamada.atendida_por=auth.uid() then return chamada.comanda_id; end if;
    raise exception 'Outro garçom já aceitou o chamado';
  end if;
  select * into a from public.atendimentos where mesa_id=p_mesa and restaurante_id=rid and encerrado_em is null for update;
  if found then
    if a.garcom_responsavel_id is null then
      update public.atendimentos set garcom_responsavel_id=auth.uid() where id=a.id and restaurante_id=rid;
      insert into public.atendimentos_garcons values(rid,a.id,auth.uid()) on conflict do nothing;
    elsif a.garcom_responsavel_id<>auth.uid() then
      raise exception 'Essa mesa já tem um responsável';
    end if;
  end if;
  update foodlive_private.chamadas_qr set atendida_em=clock_timestamp(),atendida_por=auth.uid(),comanda_id=a.id where mesa_id=p_mesa;
  update public.notificacoes set lida_em=coalesce(lida_em,clock_timestamp())
    where restaurante_id=rid and mesa_id=p_mesa and tipo='CHAMADA_MESA' and criado_em=p_chamada_em;
  return a.id;
end $$;
