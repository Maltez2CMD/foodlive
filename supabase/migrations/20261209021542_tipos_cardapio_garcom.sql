alter table public.categorias add column tipo_cardapio text
  check (tipo_cardapio in ('COMIDA','BEBIDA'));

grant update (tipo_cardapio) on public.categorias to authenticated;
