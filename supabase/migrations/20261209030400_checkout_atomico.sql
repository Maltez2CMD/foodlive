create function public.receber_e_fechar_comanda(
  p_id uuid, p_comanda uuid, p_valor numeric, p_forma text, p_dinheiro_entregue numeric
) returns void
language plpgsql security invoker set search_path='' as $$
begin
  perform public.receber_comanda_v1(p_id,p_comanda,p_valor,p_forma,p_dinheiro_entregue);
  perform public.encerrar_atendimento(p_comanda);
end $$;

revoke all on function public.receber_e_fechar_comanda(uuid,uuid,numeric,text,numeric) from public,anon;
grant execute on function public.receber_e_fechar_comanda(uuid,uuid,numeric,text,numeric) to authenticated;
