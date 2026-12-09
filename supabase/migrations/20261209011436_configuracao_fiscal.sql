create table public.configuracoes_fiscais (
  restaurante_id uuid primary key references public.restaurantes(id),
  uf text not null check (uf in (
    'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA',
    'PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'
  )),
  emissor text not null default '' check (char_length(emissor) <= 80)
);

alter table public.configuracoes_fiscais enable row level security;
revoke all on public.configuracoes_fiscais from public, anon, authenticated;
grant select, insert, update on public.configuracoes_fiscais to authenticated;

create policy proprietario_configuracao_fiscal on public.configuracoes_fiscais
for all to authenticated
using (exists (
  select 1 from public.identidade() i
  where i.perfil = 'PROPRIETARIO' and i.restaurante_id = configuracoes_fiscais.restaurante_id
))
with check (exists (
  select 1 from public.identidade() i
  where i.perfil = 'PROPRIETARIO' and i.restaurante_id = configuracoes_fiscais.restaurante_id
));
