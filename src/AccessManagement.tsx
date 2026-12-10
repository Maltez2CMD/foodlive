import { focusForm } from './formFocus';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { FunctionsHttpError } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Restaurant } from './Management';
import { watchChanges } from './realtime';

import { operationalRoles as roles, canEditEmployee } from './permissions';
type Role = keyof typeof roles;
type Staff = {id:string;nome:string;login:string;perfil:Role;ativo:boolean;pode_gerenciar_equipe:boolean};
type Sector = {id:string;nome:string;ativo:boolean};
type Link = {usuario_id:string;setor_id:string};

export function AccessManagement({db,restaurant,owners,onChange,actorRole='SUPER_ADMIN',canManageTeam=true}:{
  db:SupabaseClient; restaurant:Restaurant; owners:{id:string;nome:string}[]; onChange:()=>Promise<void>;
  actorRole?:'SUPER_ADMIN'|'PROPRIETARIO'|'GERENTE';canManageTeam?:boolean;
}) {
  const [staff,setStaff]=useState<Staff[]>([]);
  const [sectors,setSectors]=useState<Sector[]>([]);
  const [links,setLinks]=useState<Link[]>([]);
  const [mode,setMode]=useState<'list'|'new'|'edit'>('list');
  const [editing,setEditing]=useState<Staff>();
  const [role,setRole]=useState<Role>('GARCOM');
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [reset,setReset]=useState<{id:string;nome:string}>();
  const [search,setSearch]=useState('');
  const [sectorFilter,setSectorFilter]=useState('');
  const [roleFilter,setRoleFilter]=useState<Role|''>('');
  const [activeFilter,setActiveFilter]=useState('');
  const [createdInfo,setCreatedInfo]=useState<{login:string;url:string}>();
  const sectorRequired=role==='COZINHA'||role==='BAR';
  const teamUrl=new URL('/r/'+restaurant.slug,import.meta.env.VITE_PUBLIC_APP_URL||location.origin).href;
  const canAssignManager=actorRole==='SUPER_ADMIN'||actorRole==='PROPRIETARIO';
  const availableRoles:Role[]=canAssignManager?Object.keys(roles) as Role[]:['GARCOM','COZINHA','BAR','BALCAO','CAIXA'];
  const visibleStaff=staff.filter(person=>(!search||`${person.nome} ${person.login}`.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR')))
    &&(!sectorFilter||links.some(link=>link.usuario_id===person.id&&link.setor_id===sectorFilter))&&(!roleFilter||person.perfil===roleFilter)&&(!activeFilter||(activeFilter==='ativo')===person.ativo));
  const say=(e:unknown)=>e&&typeof e==='object'&&'message' in e?String(e.message):String(e);

  async function load(isCurrent=()=>true){
    const [people,departments,assignments]=await Promise.all([
      db.from('usuarios').select('id,nome,login,perfil,ativo,pode_gerenciar_equipe').eq('restaurante_id',restaurant.id).in('perfil',Object.keys(roles)).order('nome'),
      db.from('setores').select('id,nome,ativo').eq('restaurante_id',restaurant.id).order('nome'),
      db.from('usuarios_setores').select('usuario_id,setor_id').eq('restaurante_id',restaurant.id),
    ]);
    for(const result of [people,departments,assignments])if(result.error)throw result.error;
    if(!isCurrent())return;
    setStaff((people.data??[]) as Staff[]);
    setSectors((departments.data??[]) as Sector[]);
    setLinks(assignments.data??[]);
  }

  useEffect(()=>{
    let current=true;
    const stop=watchChanges(db,restaurant.id,['usuarios','setores','usuarios_setores'],async()=>{
      try{await load(()=>current);}finally{if(current)setLoading(false);}
    },e=>setError(say(e)));
    return ()=>{current=false;stop();};
  },[db,restaurant.id]);

  async function invoke(body:Record<string,unknown>){
    const result=await db.functions.invoke('funcionarios',{body});
    if(result.error instanceof FunctionsHttpError){
      const response=result.error.context as Response;
      const detail=await response.json().catch(()=>null);
      throw new Error(detail?.error??detail?.message??'Erro HTTP '+response.status);
    }
    if(result.error)throw result.error;
    if(result.data?.error)throw new Error(result.data.error);
  }

  function run(work:()=>Promise<void>,success:string){
    setBusy(true);
    setError('');
    setMessage('');
    void work().then(()=>setMessage(success)).catch(e=>setError(say(e))).finally(()=>setBusy(false));
  }

  function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const input=new FormData(event.currentTarget);
    run(async()=>{
      const nome=String(input.get('nome')??'').trim();
      const login=String(input.get('login')??'').trim().toLowerCase();
      const setorIds=sectorRequired?input.getAll('setor'):[];
      if(sectorRequired&&setorIds.length===0)throw new Error('Selecione pelo menos um setor de produção.');
      if(editing){
        const {error:saveError}=await db.rpc('salvar_perfil_privado',{
          p_restaurante:restaurant.id,p_id:editing.id,p_nome:nome,p_perfil:role,p_ativo:input.has('ativo'),p_setores:setorIds,
          p_pode_gerenciar_equipe:role==='GERENTE'&&(actorRole==='SUPER_ADMIN'?editing.pode_gerenciar_equipe:actorRole==='PROPRIETARIO'&&input.has('gerenciarEquipe')),
        });
        if(saveError)throw saveError;
      }else{
        await invoke({restaurante_id:restaurant.id,nome,login,
          senha:input.get('senha'),perfil:role,setores:setorIds,ativo:input.has('ativo'),
          pode_gerenciar_equipe:actorRole==='PROPRIETARIO'&&role==='GERENTE'&&input.has('gerenciarEquipe')});
        setCreatedInfo({login,url:teamUrl});
      }
      setMode('list');setEditing(undefined);
      await Promise.all([load(),onChange()]);
    },editing?'Perfil atualizado.':'Conta da equipe criada.');
  }

  return <div className="private-access admin-detail-block">
    <div className="panel-heading">
      <h3>Equipe</h3>
      {canManageTeam&&restaurant.ativo&&mode==='list'&&<button disabled={busy||loading} onClick={()=>{setEditing(undefined);setRole('GARCOM');setMode('new');}}>Novo funcionário</button>}
    </div>
    <p>As contas criadas aqui pertencem a <strong>{restaurant.nome}</strong>. <a href={teamUrl}>Abrir login da equipe</a>.</p>
    {location.protocol!=='https:'&&!import.meta.env.VITE_PUBLIC_APP_URL&&<p>Esta prévia é local. Para a equipe entrar pelo celular, use o endereço HTTPS publicado.</p>}
    {error&&<p className="notice" role="alert">{error}</p>}
    {message&&<p className="access-success" role="status">{message}</p>}
    {createdInfo&&<div className="staff-created" role="status"><strong>Acesso criado</strong><p>Usuário: <b>{createdInfo.login}</b></p><p>Endereço da equipe: <a href={createdInfo.url}>{createdInfo.url}</a></p><p>Envie a senha inicial ao funcionário por um canal privado. Ela não será exibida novamente.</p><button type="button" className="ghost" onClick={()=>void navigator.clipboard.writeText(`FoodLive · ${restaurant.nome}\nEndereço: ${createdInfo.url}\nUsuário: ${createdInfo.login}`).then(()=>setMessage('Endereço e usuário copiados.')).catch(()=>setError('Não foi possível copiar automaticamente. Selecione e copie os dados acima.'))}>Copiar acesso</button></div>}
    {loading?<p role="status">Carregando equipe…</p>:<>
      <div className="staff-metrics"><span>{staff.filter(x=>x.ativo).length} ativos</span><span>{staff.filter(x=>!x.ativo).length} inativos</span></div>
      <div className="admin-filters"><label>Buscar funcionário<input type="search" placeholder="Nome ou usuário" value={search} onChange={e=>setSearch(e.target.value)}/></label><label>Perfil<select value={roleFilter} onChange={e=>setRoleFilter(e.target.value as Role|'')}><option value="">Todos os perfis</option>{availableRoles.map(x=><option key={x} value={x}>{roles[x]}</option>)}</select></label><label>Setor<select value={sectorFilter} onChange={e=>setSectorFilter(e.target.value)}><option value="">Todos</option>{sectors.map(s=><option key={s.id} value={s.id}>{s.nome}</option>)}</select></label><label>Acesso<select value={activeFilter} onChange={e=>setActiveFilter(e.target.value)}><option value="">Todos</option><option value="ativo">Ativos</option><option value="inativo">Inativos</option></select></label></div>
      {!visibleStaff.length&&<p className="admin-empty">{staff.length?'Nenhum funcionário corresponde aos filtros.':'Nenhuma conta de equipe cadastrada.'}</p>}
      <ul className="admin-records">{visibleStaff.map(person=><li key={person.id}>
        <div><strong>{person.nome}</strong><p>{person.login} · {roles[person.perfil]}</p></div>
        <span className={'admin-status'+(person.ativo?' is-active':'')}>{person.ativo?'Ativo':'Inativo'}</span>
        {canManageTeam&&actorRole!=='SUPER_ADMIN'&&canEditEmployee(actorRole,person.perfil,canManageTeam)&&<><button className="ghost" disabled={busy} onClick={()=>{setEditing(person);setRole(availableRoles.includes(person.perfil)?person.perfil:'GARCOM');setMode('edit');}}>Editar</button>
        <button className="ghost" disabled={busy} onClick={()=>setReset(person)}>Redefinir senha</button></>}
      </li>)}</ul>
    </>}
    {actorRole==='SUPER_ADMIN'&&owners.map(owner=><button key={owner.id} type="button" className="ghost" disabled={busy} onClick={()=>setReset(owner)}>
      Redefinir senha de {owner.nome}
    </button>)}
    {mode!=='list'&&<form ref={focusForm} key={editing?.id??'new'} className="private-access-form" onSubmit={save}>
      <h4>{editing?'Editar acesso':'Criar acesso da equipe'}</h4>
      <label>Nome<input name="nome" defaultValue={editing?.nome} minLength={2} maxLength={100} required/></label>
      {!editing&&<><label>Usuário<input name="login" pattern="[a-z0-9][a-z0-9._\-]{1,39}" maxLength={40} autoComplete="off" required/><small>Use letras minúsculas, números, ponto, hífen ou sublinhado; de 2 a 40 caracteres.</small></label>
        <label>Senha inicial<input name="senha" type="password" minLength={8} maxLength={72} autoComplete="new-password" required/><small>O funcionário deverá definir sua própria senha no primeiro acesso.</small></label></>}
      <label>Perfil<select value={role} onChange={e=>setRole(e.target.value as Role)}>
        {availableRoles.map(value=><option value={value} key={value}>{roles[value]}</option>)}
      </select></label>
      {actorRole==='PROPRIETARIO'&&role==='GERENTE'&&<label className="checkbox"><input name="gerenciarEquipe" type="checkbox" defaultChecked={editing?.pode_gerenciar_equipe??false}/>
        Pode cadastrar, editar e redefinir acesso de funcionários</label>}
      {sectorRequired&&<fieldset><legend>Setores de produção</legend>
        {sectors.filter(s=>s.ativo||links.some(link=>link.usuario_id===editing?.id&&link.setor_id===s.id)).map(sector=>
          <label key={sector.id} className="checkbox">
            <input type="checkbox" name="setor" value={sector.id} defaultChecked={links.some(link=>link.usuario_id===editing?.id&&link.setor_id===sector.id)}/>{sector.nome}
          </label>)}
      </fieldset>}
      <label className="checkbox"><input name="ativo" type="checkbox" defaultChecked={editing?.ativo??true}/>Acesso ativo</label>
      <div className="operation-actions">
        <button disabled={busy}>{busy?'Salvando…':'Salvar acesso'}</button>
        <button type="button" className="ghost" disabled={busy} onClick={()=>{setMode('list');setEditing(undefined);}}>Cancelar</button>
      </div>
    </form>}
    {reset&&<form ref={focusForm} key={reset.id} className="private-access-form" onSubmit={event=>{
      event.preventDefault();
      const input=new FormData(event.currentTarget);
      run(async()=>{await invoke({funcionario_id:reset.id,senha:input.get('senha')});setReset(undefined);},'Senha redefinida.');
    }}>
      <h4>Nova senha de {reset.nome}</h4>
      <label>Senha<input name="senha" type="password" minLength={8} maxLength={72} autoComplete="new-password" required/></label>
      <div className="operation-actions">
        <button disabled={busy}>Redefinir senha</button>
        <button type="button" className="ghost" disabled={busy} onClick={()=>setReset(undefined)}>Cancelar</button>
      </div>
    </form>}
  </div>;
}

