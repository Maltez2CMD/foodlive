export type CatalogKind='COMIDA'|'BEBIDA';

export function catalogKind(category?:{nome:string;tipo_cardapio?:CatalogKind|null},sector?:{nome:string}):CatalogKind {
  if(category?.tipo_cardapio)return category.tipo_cardapio;
  const name=(category?.nome??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const department=(sector?.nome??'').trim().toLowerCase();
  return /\b(bebidas?|refrigerantes?|sucos?|cervejas?|chopes?|chope|chopp|vinhos?|drinks?|coqueteis?|cafes?|destilados?|aguas?)\b/.test(name)||department==='bar'?'BEBIDA':'COMIDA';
}
