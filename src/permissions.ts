export const operationalRoles = {
  GERENTE:'Gerente', GARCOM:'Garçom', COZINHA:'Cozinha', BAR:'Bar', BALCAO:'Balcão', CAIXA:'Caixa',
} as const;
export function managesTeam(role:string|undefined,delegated=false){
  return role==='PROPRIETARIO'||(role==='GERENTE'&&delegated);
}
export function canEditEmployee(actor:string,target:string,delegated=false){
  return Object.hasOwn(operationalRoles,target) &&
    (actor==='PROPRIETARIO'||actor==='SUPER_ADMIN'||(actor==='GERENTE'&&delegated&&target!=='GERENTE'));
}
