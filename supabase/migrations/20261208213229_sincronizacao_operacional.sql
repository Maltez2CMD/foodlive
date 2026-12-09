-- The subscriptions use the existing SELECT policies of each published table.
do $$
declare
  current_table text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    return;
  end if;

  foreach current_table in array array[
    'restaurantes', 'usuarios', 'usuarios_setores', 'setores',
    'categorias', 'produtos', 'grupos_adicionais', 'opcoes_adicionais',
    'pedidos', 'vendas_itens', 'caixas', 'movimentos_caixa'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = current_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', current_table);
    end if;
  end loop;
end;
$$;
