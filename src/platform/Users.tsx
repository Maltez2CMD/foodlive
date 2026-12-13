import { focusForm } from '../formFocus';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { FunctionsHttpError } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Restaurant } from '../Management';
import { Drawer } from '../Comandas';
import { PasswordInput, Skeleton } from '../Design';
import { operationalRoles } from '../permissions';
import { date, msg } from './shared';

type GlobalUser = { id:string; nome:string; login:string; perfil:string; ativo:boolean; restaurante:string|null; email:string|null; criado_em:string|null; pode_gerenciar_equipe:boolean };
type Action = { kind:'create' } | { kind:'status'|'password'|'delete'; user:GlobalUser };
type Sector = { id:string; nome:string };
const roles: Record<string,string> = { SUPER_ADMIN:'Super-admin', PROPRIETARIO:'Proprietário', ...operationalRoles };
const pageSize = 50;

async function invoke(db:SupabaseClient, name:string, body:Record<string,unknown>) {
  const result=await db.functions.invoke(name,{body});
  if(result.error instanceof FunctionsHttpError){
    const response=result.error.context as Response;
    const detail=await response.json().catch(()=>null);
    throw new Error(detail?.error??detail?.message??`Erro HTTP ${response.status}`);
  }
  if(result.error)throw result.error;
  if(result.data?.error)throw new Error(result.data.error);
}

export function PlatformUsers({db,restaurants}:{db:SupabaseClient;restaurants:Restaurant[]}) {
  const [search,setSearch]=useState('');
  const [role,setRole]=useState('');
  const [active,setActive]=useState('');
  const [offset,setOffset]=useState(0);
  const [version,setVersion]=useState(0);
  const [rows,setRows]=useState<GlobalUser[]>([]);
  const [error,setError]=useState('');
  const [dialogError,setDialogError]=useState('');
  const [message,setMessage]=useState('');
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [action,setAction]=useState<Action>();

  useEffect(()=>{
    let current=true;
    setLoading(true);setError('');
    void Promise.resolve(db.rpc('plataforma_usuarios',{
      p_busca:search.trim(),p_perfil:role,p_ativo:active===''?null:active==='true',p_limite:pageSize,p_deslocamento:offset,
    })).then(({data,error:loadError})=>{
      if(!current)return;
      if(loadError)throw loadError;
      const loaded=(data??[]) as GlobalUser[];
      if(!loaded.length&&offset>0)setOffset(previous=>Math.max(0,previous-pageSize));
      else setRows(loaded);
    }).catch(cause=>{if(current)setError(msg(cause));}).finally(()=>{if(current)setLoading(false);});
    return ()=>{current=false;};
  },[db,search,role,active,offset,version]);

  function open(next:Action){setAction(next);setDialogError('');setMessage('');}

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!action||busy)return;
    const input=new FormData(event.currentTarget);
    const read=(key:string)=>String(input.get(key)??'').trim();
    setBusy(true);setDialogError('');
    try {
      if(action.kind==='create'){
        const profile=read('perfil');
        const credentials={restaurante_id:read('restaurante'),nome:read('nome'),senha:input.get('senha')};
        if(profile==='PROPRIETARIO')await invoke(db,'admin',{acao:'criar',...credentials,email:read('email')});
        else await invoke(db,'funcionarios',{...credentials,perfil:profile,login:read('login').toLowerCase(),setores:input.getAll('setor')});
        setSearch(profile==='PROPRIETARIO'?read('email'):read('login'));setRole('');setActive('');setOffset(0);
        setMessage('Conta criada. Compartilhe a senha inicial em privado.');
      }else if(action.kind==='password'){
        await invoke(db,'admin',{acao:'redefinir_senha',usuario_id:action.user.id,senha:input.get('senha')});
        setMessage('Senha atualizada.');
      }else if(action.kind==='status'){
        const {error:saveError}=await db.rpc('plataforma_usuario_status',{p_id:action.user.id,p_ativo:!action.user.ativo,p_justificativa:read('motivo')});
        if(saveError)throw saveError;
        setMessage(action.user.ativo?'Conta desativada.':'Conta reativada.');
      }else{
        const {error:deleteError}=await db.rpc('plataforma_excluir_usuario',{p_id:action.user.id,p_confirmacao:read('confirmacao'),p_justificativa:read('motivo')});
        if(deleteError)throw deleteError;
        setMessage('Conta excluída.');
      }
      setAction(undefined);setVersion(previous=>previous+1);
    }catch(cause){setDialogError(msg(cause));}finally{setBusy(false);}
  }

  const title=action?.kind==='create'?'Nova conta':action?.kind==='password'?'Redefinir senha':action?.kind==='delete'?'Excluir conta':action?.user.ativo?'Desativar conta':'Reativar conta';
  return <section className="admin-suite">
    <div className="admin-title"><div><h1>Usuários e acessos</h1><p>Gerencie proprietários e funcionários de todos os restaurantes.</p></div><button type="button" onClick={()=>open({kind:'create'})} disabled={!restaurants.some(restaurant=>restaurant.ativo)}>Nova conta</button></div>
    {message&&<p className="access-success" role="status">{message}</p>}
    {error&&<p className="notice" role="alert">{error}</p>}
    <div className="admin-filters">
      <label>Nome, login, e-mail ou restaurante<input type="search" value={search} onChange={event=>{setSearch(event.target.value);setOffset(0);}}/></label>
      <label>Perfil<select value={role} onChange={event=>{setRole(event.target.value);setOffset(0);}}><option value="">Todos</option>{Object.entries(roles).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <label>Situação<select value={active} onChange={event=>{setActive(event.target.value);setOffset(0);}}><option value="">Todas</option><option value="true">Ativos</option><option value="false">Inativos</option></select></label>
    </div>
    {loading?<Skeleton label="Carregando usuários…"/>:!error&&(!rows.length?<p className="admin-empty">Nenhum usuário encontrado.</p>:<div className="sales-table-wrap" role="region" tabIndex={0} aria-label="Usuários da plataforma"><table className="sales-table">
      <thead><tr><th>Usuário</th><th>Login / e-mail</th><th>Restaurante</th><th>Perfil</th><th>Criado em</th><th>Status</th><th>Ações</th></tr></thead>
      <tbody>{rows.map(user=><tr key={user.id}>
        <th scope="row">{user.nome}</th><td>{user.login}{user.email&&user.email!==user.login&&<small className="platform-subline">{user.email}</small>}</td><td>{user.restaurante??'FoodLive'}</td>
        <td>{roles[user.perfil]??user.perfil}{user.pode_gerenciar_equipe&&<small className="platform-subline">Gerencia equipe</small>}</td><td>{date(user.criado_em)}</td><td>{user.ativo?'Ativo':'Inativo'}</td>
        <td><div className="operation-actions">
          <button type="button" className="ghost" onClick={()=>open({kind:'status',user})}>{user.ativo?'Desativar':'Reativar'}</button>
          <button type="button" className="ghost" disabled={user.perfil==='SUPER_ADMIN'&&!user.ativo} onClick={()=>open({kind:'password',user})}>Redefinir senha</button>
          {user.perfil!=='SUPER_ADMIN'&&<button type="button" className="text-button account-delete" onClick={()=>open({kind:'delete',user})}>Excluir</button>}
        </div></td>
      </tr>)}</tbody>
    </table></div>)}
    <nav className="catalog-pages" aria-label="Paginação de usuários"><button className="ghost" disabled={offset===0||loading} onClick={()=>setOffset(Math.max(0,offset-pageSize))}>Anterior</button><span>Página {offset/pageSize+1}</span><button className="ghost" disabled={!!error||rows.length<pageSize||loading} onClick={()=>setOffset(offset+pageSize)}>Próxima</button></nav>
    {action&&<Drawer title={title} onClose={()=>{if(!busy)setAction(undefined);}}>
      <form ref={focusForm} className="sheet-form" onSubmit={event=>void submit(event)}>
        {action.kind==='create'?<AccountFields db={db} restaurants={restaurants}/>:<>
          <p><strong>{action.user.nome}</strong> · {action.user.login} · {action.user.restaurante??'FoodLive'}</p>
          {action.kind==='delete'&&<>
            <p className="notice">A exclusão é permanente. Contas com histórico operacional devem ser desativadas.</p>
            <label>Digite o usuário <strong>{action.user.login}</strong> para confirmar<input name="confirmacao" required autoComplete="off" autoCapitalize="none" spellCheck={false}/></label>
          </>}
          {action.kind==='password'?<label>Nova senha<PasswordInput minimum={8} autocomplete="new-password"/></label>:<label>Justificativa<input name="motivo" minLength={5} maxLength={500} required/></label>}
        </>}
        {dialogError&&<p className="notice" role="alert">{dialogError}</p>}
        <div className="operation-actions"><button disabled={busy} className={action.kind==='delete'?'account-delete-confirm':undefined}>{busy?'Processando…':action.kind==='create'?'Criar conta':title}</button><button type="button" className="ghost" disabled={busy} onClick={()=>setAction(undefined)}>Cancelar</button></div>
      </form>
    </Drawer>}
  </section>;
}

function AccountFields({db,restaurants}:{db:SupabaseClient;restaurants:Restaurant[]}) {
  const [restaurantId,setRestaurantId]=useState('');
  const [role,setRole]=useState('GARCOM');
  const [sectors,setSectors]=useState<Sector[]>([]);
  const [sectorError,setSectorError]=useState('');
  const [loading,setLoading]=useState(false);
  const production=role==='BAR'||role==='COZINHA';
  useEffect(()=>{
    if(!production||!restaurantId)return;
    let current=true;
    setLoading(true);setSectors([]);setSectorError('');
    void Promise.resolve(db.from('setores').select('id,nome').eq('restaurante_id',restaurantId).eq('ativo',true).order('nome')).then(({data,error})=>{
      if(!current)return;
      if(error)throw error;
      setSectors(data??[]);
    }).catch(cause=>{if(current)setSectorError(msg(cause));}).finally(()=>{if(current)setLoading(false);});
    return ()=>{current=false;};
  },[db,production,restaurantId]);
  return <>
    <label>Restaurante<select name="restaurante" value={restaurantId} onChange={event=>{setSectors([]);setRestaurantId(event.target.value);}} required><option value="">Selecione um restaurante ativo</option>{restaurants.filter(item=>item.ativo).map(item=><option key={item.id} value={item.id}>{item.nome}</option>)}</select></label>
    <label>Perfil<select name="perfil" value={role} onChange={event=>setRole(event.target.value)}>{Object.entries({PROPRIETARIO:'Proprietário',...operationalRoles}).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    <label>Nome<input name="nome" minLength={2} maxLength={100} required/></label>
    {role==='PROPRIETARIO'?<label>E-mail<input name="email" type="email" maxLength={254} required/></label>:<label>Usuário<input name="login" autoComplete="off" autoCapitalize="none" pattern="[a-z0-9][a-z0-9._\-]{1,39}" maxLength={40} required/></label>}
    {production&&restaurantId&&<fieldset key={restaurantId}><legend>Setores de produção</legend>{loading?<p>Carregando setores…</p>:sectorError?<p role="alert">{sectorError}</p>:sectors.length?sectors.map(sector=><label key={sector.id} className="checkbox"><input name="setor" type="checkbox" value={sector.id}/>{sector.nome}</label>):<p>Cadastre um setor ativo no restaurante antes de criar esta conta.</p>}</fieldset>}
    <label>Senha inicial<PasswordInput minimum={8} autocomplete="new-password"/></label>
  </>;
}
