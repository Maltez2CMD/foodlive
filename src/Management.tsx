import { focusDetailsForm, focusForm } from './formFocus';
import { RestaurantExtras } from './platform/RestaurantExtras';
import { AccessManagement } from './AccessManagement';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { FunctionsHttpError } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';

export type Restaurant = {
  id:string; nome:string; slug:string; ativo:boolean; tipo:string|null; whatsapp:string|null;
  limite_atraso:number; fuso?:string; onboarding_etapa:number|null; criado_em:string|null; logo:string|null;
  plano?:'CARDAPIO_QR'|'PDV'; funcionarios_ativos?:number;
};
type Props = {db:SupabaseClient;reload:()=>Promise<void>};
type Owner = {id:string;nome:string;login:string;ativo:boolean};
type Stats = {restaurante_id:string;proprietarios:Owner[];pedidos:number;equipe:number};
type Audit = {id:number;tabela:string;acao:string;criado_em:string;restaurante_id:string|null};
type PlatformRestaurant=Restaurant&{proprietario:string|null;proprietario_id:string|null;proprietario_login:string|null;funcionarios:number;mesas:number;pedidos:number;mensalidade:number|null;isento:boolean;dia_vencimento:number|null;proximo_vencimento:string|null;situacao_financeira:string};
const types=['Restaurante','Bar','Lanchonete','Pizzaria','Outro'];
const fail=(e:unknown)=>e&&typeof e==='object'&&'message' in e?String(e.message):String(e);

export function Onboarding({db,restaurant:r,reload,openAdmin}:Props&{restaurant:Restaurant;openAdmin:(tab:string)=>void}){
  const steps=['Dados do estabelecimento','Logotipo e informações comerciais','Mesas','Setores','Categorias','Produtos','Acessos da equipe','Finalização'];
  const [step,setStep]=useState(Math.min(r.onboarding_etapa??0,7));
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);
  const [logo,setLogo]=useState('');
  useEffect(()=>{
    if(r.logo) void db.storage.from('cardapio').createSignedUrl(r.logo,3600).then(({data})=>setLogo(data?.signedUrl??''));
  },[db,r.logo]);
  async function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const f=new FormData(e.currentTarget);
    setMsg('');setBusy(true);
    try{
      if(step===0){
        const {error}=await db.rpc('configurar_restaurante',{p_nome:f.get('nome'),p_tipo:f.get('tipo'),p_whatsapp:f.get('whatsapp'),p_atraso:r.limite_atraso});
        if(error) throw error;
      }
      let path:string|undefined;
      const file=f.get('logo');
      if(step===1&&file instanceof File&&file.size){
        if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5242880)throw new Error('Use JPG, PNG ou WebP de até 5 MB.');
        path=r.id+'/'+crypto.randomUUID()+'.'+file.type.split('/')[1];
        const {error}=await db.storage.from('cardapio').upload(path,file);
        if(error)throw error;
      }
      if(step===2&&Number(f.get('quantidade'))>0){
        const {error}=await db.rpc('cadastrar_mesas',{p_inicio:Number(f.get('inicio')),p_quantidade:Number(f.get('quantidade'))});
        if(error)throw error;
      }
      const {error}=await db.rpc('salvar_onboarding',{p_etapa:step+1,p_logo:path??null});
      if(error) throw error;
      await reload();
      if(step<7)setStep(step+1);
      setMsg(step===7?'Configuração concluída.':'Progresso salvo.');
    }catch(error){setMsg(fail(error));}finally{setBusy(false);}
  }
  return <section><h2>Configuração inicial</h2><label>Progresso salvo <progress max={steps.length} value={r.onboarding_etapa??0}/></label><label>Etapa<select value={step} onChange={e=>setStep(Number(e.target.value))}>{steps.map((name,index)=><option key={name} value={index}>{name}</option>)}</select></label>
    {msg&&<p className="notice" role="status">{msg}</p>}
    <form key={step} onSubmit={save}>
      {step===0&&<><label>Nome<input name="nome" defaultValue={r.nome} minLength={2} maxLength={100} required/></label><label>Tipo<select name="tipo" defaultValue={r.tipo??types[0]}>{types.map(t=><option key={t}>{t}</option>)}</select></label><label>WhatsApp<input name="whatsapp" defaultValue={r.whatsapp??''} maxLength={30} type="tel"/></label></>}
      {step===1&&<>{logo&&<img className="productphoto" src={logo} alt="Logotipo atual"/>}<label>Logotipo<input name="logo" type="file" accept="image/jpeg,image/png,image/webp"/></label></>}
      {step===2&&<><label>Numeração inicial<input name="inicio" type="number" min="1" max="10000" defaultValue="1" required/></label><label>Quantidade de mesas a cadastrar<input name="quantidade" type="number" min="0" max="200" defaultValue="0" required/></label></>}
      {step>=3&&step<=5&&<button type="button" className="ghost" onClick={()=>openAdmin(['setores','categorias','produtos'][step-3])}>Abrir cadastro de {steps[step].toLowerCase()}</button>}
      {step===6&&<><p>O proprietário gerencia a equipe. Ele também pode liberar essa permissão para um gerente.</p><button type="button" className="ghost" onClick={()=>openAdmin('usuarios')}>Abrir equipe</button></>}{step===7&&<p>Confira os cadastros e compartilhe com a equipe o endereço do restaurante.</p>}
      <button disabled={busy}>{step===7?'Concluir configuração':'Salvar e continuar'}</button>
    </form></section>;
}

export function Platform({db,restaurants,reload,onNavigate=()=>{}}: Props&{restaurants:Restaurant[];onNavigate?:(id:string)=>void}){
  const [stats,setStats]=useState<Stats[]>([]);
  const [audit,setAudit]=useState<Audit[]>([]);
  const [platformRows,setPlatformRows]=useState<PlatformRestaurant[]>([]);
  const [selected,setSelected]=useState('');
  const [creating,setCreating]=useState(false);
  const [showAudit,setShowAudit]=useState(false);
  const [detail,setDetail]=useState<'visao'|'cadastro'|'proprietario'|'equipe'|'financeiro'|'historico'|'suporte'|'configuracoes'>('proprietario');
  const [name,setName]=useState('');
  const [customSlug,setCustomSlug]=useState<string>();
  const heading=useRef<HTMLHeadingElement>(null);
  const viewChanged=useRef(false);
  const [metricsReady,setMetricsReady]=useState(false);
  const [loading,setLoading]=useState(true);
  const [search,setSearch]=useState('');
  const [status,setStatus]=useState('');
  const [listPage,setListPage]=useState(0);
  const [sort,setSort]=useState('nome');
  const generation=useRef(0);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const restaurant=restaurants.find(r=>r.id===selected)??platformRows.find(r=>r.id===selected);
  const page=restaurant?'detail':creating?'create':showAudit?'activity':'list';
  const suggestedSlug=name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,48).replace(/^-|-$/g,'');
  useEffect(()=>{
    if(viewChanged.current)heading.current?.focus();
    viewChanged.current=true;
  },[page]);
  async function refresh(){
    const run=++generation.current;
    const [usage,history,companyList]=await Promise.all([
      db.rpc('visao_plataforma'),
      db.from('auditoria').select('id,tabela,acao,criado_em,restaurante_id').order('criado_em',{ascending:false}).limit(40),
      db.rpc('plataforma_restaurantes',{p_busca:search,p_status:status,p_limite:21,p_deslocamento:listPage*20,p_ordem:sort}),
    ]);
    if(run!==generation.current)return;
    if(usage.error)throw usage.error;
    if(history.error)throw history.error;
    if(companyList.error)throw companyList.error;
    setStats(usage.data??[]);setAudit(history.data??[]);setPlatformRows((companyList.data??[]) as PlatformRestaurant[]);setMetricsReady(true);
  }
  useEffect(()=>{let active=true;void refresh().catch(e=>{if(active)setMessage(fail(e));}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[db,search,status,listPage,sort]);
  function execute(work:()=>Promise<void>){
    setMessage('');setBusy(true);
    void work().then(async()=>{await Promise.all([reload(),refresh()]);setMessage('Alteração salva.');}).catch(e=>setMessage(fail(e))).finally(()=>setBusy(false));
  }
  async function rpc(name:string,args:Record<string,unknown>){
    const {data,error}=await db.rpc(name,args);if(error)throw error;return data;
  }
  function form(e:FormEvent<HTMLFormElement>,work:(f:FormData)=>Promise<void>){
    e.preventDefault();const data=new FormData(e.currentTarget);execute(()=>work(data));
  }
  const visible=platformRows.slice(0,20);
  const ficha=platformRows.find(r=>r.id===selected);
  const owners = stats.find(row=>row.restaurante_id===restaurant?.id)?.proprietarios ?? [];
  const metrics = [
    ['Restaurantes', restaurants.length],
    ['Restaurantes ativos', restaurants.filter(r=>r.ativo).length],
    ['Pedidos registrados', metricsReady ? stats.reduce((sum,r)=>sum+Number(r.pedidos),0) : '—'],
    ['Funcionários ativos', metricsReady ? stats.reduce((sum,r)=>sum+Number(r.equipe),0) : '—'],
  ];

  function selectRestaurant(id: string) {
    setCreating(false);
    setSelected(id);
    setDetail(stats.find(s=>s.restaurante_id===id)?.proprietarios.length?'visao':'proprietario');
  }

  const headingText=page==='detail'?restaurant!.nome:page==='create'?'Novo restaurante':page==='activity'?'Atividade':'Restaurantes';
  function openList(){
    setSelected('');
    setCreating(false);
    setShowAudit(false);
  }
  return <div className="admin-suite simplified-admin">
    <div className="admin-title">
      <div>
        {page!=='list'&&<button type="button" className="text-button" onClick={openList}>← Restaurantes</button>}
        <h1 ref={heading} tabIndex={-1}>{headingText}</h1>
      </div>
      {page==='list'&&<div className="operation-actions">
        <button className="ghost" onClick={()=>setShowAudit(true)}>Atividade</button>
        <button onClick={()=>{setName('');setCustomSlug(undefined);setCreating(true);}}>Novo restaurante</button>
      </div>}
    </div>
    {message&&<p role="status" className="notice">{message}</p>}
    {page==='list'&&<section className="admin-list" aria-label="Lista de restaurantes">
      <div className="admin-filters">
        <label>Buscar restaurante<input type="search" placeholder="Nome ou endereço" value={search} onChange={e=>{setListPage(0);setSearch(e.target.value);}}/></label>
        <label>Situação<select value={status} onChange={e=>{setListPage(0);setStatus(e.target.value);}}><option value="">Todas</option><option value="ATIVO">Ativos</option><option value="SUSPENSO">Suspensos</option></select></label>
      </div>
      {visible.length===0&&<p className="admin-empty" role="status">{restaurants.length?'Nenhum restaurante corresponde aos filtros.':'Nenhum restaurante cadastrado.'}</p>}
      <label>Ordenar por<select value={sort} onChange={e=>{setSort(e.target.value);setListPage(0);}}><option value="nome">Nome</option><option value="equipe">Quantidade de funcionários</option></select></label>
      <div className="sales-table-wrap" role="region" tabIndex={0} aria-label="Restaurantes"><table className="sales-table"><thead><tr>{['Restaurante','Plano','Proprietário','Contato','Cadastro','Equipe','Mensalidade','Vencimento','Financeiro','Acesso',''].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{visible.map(r=><tr key={r.id}>
        <td>{r.nome}</td><td>{restaurants.find(restaurant=>restaurant.id===r.id)?.plano==='CARDAPIO_QR'?'Cardápio QR':'FoodLive PDV'}</td><td>{r.proprietario??'Não vinculado'}</td><td>{r.whatsapp??'—'}</td><td>{r.criado_em?.slice(0,10)??'—'}</td><td>{r.funcionarios}</td><td>{r.isento?'Isento':r.mensalidade==null?'Sem contrato':Number(r.mensalidade).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</td><td>{r.proximo_vencimento??'—'}</td><td>{r.situacao_financeira}</td><td>
        <span className={'admin-status'+(r.ativo?' is-active':'')}>{r.ativo?'Ativo':'Suspenso'}</span></td>
        <td><button className="ghost" aria-label={'Abrir '+r.nome} onClick={()=>selectRestaurant(r.id)}>Abrir</button></td>
      </tr>)}</tbody></table></div><div className="catalog-pages"><button disabled={!listPage} onClick={()=>setListPage(n=>n-1)}>Anterior</button><button disabled={platformRows.length<=20} onClick={()=>setListPage(n=>n+1)}>Próxima</button></div>
    </section>}
    {page==='create'&&<section className="admin-detail compact-form">
      <form ref={focusForm} onSubmit={e=>form(e,async f=>{
        const slug=String(f.get('slug')??'').trim();
        if(slug.length<3||slug==='plataforma')throw new Error('Escolha um endereço válido para a equipe.');
        const id=await rpc('criar_restaurante',{p_nome:f.get('nome'),p_slug:slug});
        selectRestaurant(id);
      })}>
        <label>Nome do restaurante<input name="nome" minLength={2} maxLength={100} value={name} onChange={e=>setName(e.target.value)} required/></label>
        <label>Endereço da equipe<input name="slug" minLength={3} maxLength={48} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={customSlug??suggestedSlug} onChange={e=>setCustomSlug(e.target.value)} required/></label>
        <button disabled={busy}>{busy?'Cadastrando…':'Cadastrar restaurante'}</button>
      </form>
    </section>}
    {restaurant&&page==='detail'&&<section className="admin-detail" key={restaurant.id}>
      <nav className="task-nav" aria-label="Administração do restaurante">
        {([['visao','Visão geral'],['cadastro','Dados cadastrais'],['proprietario','Proprietários'],['equipe','Funcionários'],['financeiro','Financeiro'],['historico','Histórico'],['suporte','Suporte'],['configuracoes','Configurações']] as const).map(([value,label])=>
          <button key={value} aria-pressed={detail===value} type="button" className={detail===value?'':'ghost'} onClick={()=>setDetail(value)}>{label}</button>
        )}
      </nav>
      {['visao','cadastro','historico','financeiro','suporte'].includes(detail)&&ficha&&<RestaurantExtras key={detail+restaurant.id} db={db} page={detail} restaurant={ficha} reload={refresh}/>}
      {detail==='proprietario'&&<div className="admin-detail-block">
          {loading&&<p role="status">Carregando proprietários…</p>}
          {owners.map(o=><form key={o.id} onSubmit={e=>form(e,async f=>{
            await rpc('gerir_proprietario',{p_id:o.id,p_nome:f.get('nome'),p_ativo:f.has('ativo')});
          })}>
            <label>Nome<input name="nome" defaultValue={o.nome} minLength={2} maxLength={100} required/></label>
            <p>{o.login}</p>
            <label className="checkbox"><input name="ativo" type="checkbox" defaultChecked={o.ativo}/>Acesso ativo</label>
            <button disabled={busy}>Salvar proprietário</button>
          </form>)}
          {metricsReady&&owners.length===0&&!restaurant.ativo&&<p>Ative o restaurante para vincular um proprietário.</p>}
          {metricsReady&&restaurant.ativo&&<details onToggle={focusDetailsForm}><summary>{owners.length?'Substituir proprietário':'Vincular proprietário'}</summary><form onSubmit={e=>form(e,async f=>{
            if(owners.length&&!window.confirm('Substituir o proprietário e desativar o acesso anterior?'))throw new Error('Substituição cancelada.');
            const {data,error}=await db.functions.invoke('admin',{body:{acao:owners.length?'substituir':'criar',anterior:owners[0]?.id,motivo:f.get('motivo'),restaurante_id:restaurant.id,nome:f.get('nome'),email:f.get('email'),senha:f.get('senha')}});
            if(error instanceof FunctionsHttpError){
              const response=error.context as Response;
              const detail:unknown=await response.json().catch(()=>null);
              if(detail&&typeof detail==='object'){
                if('error' in detail&&typeof detail.error==='string')throw new Error(detail.error);
                if('message' in detail&&typeof detail.message==='string')throw new Error(detail.message);
              }
              throw new Error('O Supabase recusou a criação do proprietário (HTTP '+response.status+').');
            }
            if(error)throw error;
            if(data?.error)throw new Error(data.error);
          })}>
            <label>Nome<input name="nome" minLength={2} maxLength={100} required/></label>
            <label>E-mail<input name="email" type="email" required/></label>
            <label>Senha inicial<input name="senha" type="password" autoComplete="new-password" minLength={8} maxLength={72} required/></label>
            {owners.length>0&&<label>Motivo da substituição<input name="motivo" required minLength={5} maxLength={500}/></label>}
            <button disabled={busy}>{busy?'Salvando…':owners.length?'Confirmar substituição':'Vincular proprietário'}</button>
          </form></details>}
      </div>}
      {detail==='equipe'&&<AccessManagement key={restaurant.id} db={db} restaurant={restaurant} owners={owners} onChange={refresh}/>}
      {detail==='configuracoes'&&<div className="admin-detail-block">
        <form key={restaurant.id+restaurant.plano} onSubmit={event=>form(event,async fields=>{
          await rpc('plataforma_alterar_plano',{p_restaurante:restaurant.id,p_plano:fields.get('plano')});
          await reload();await refresh();
        })}>
          <label>Plano do restaurante<select name="plano" defaultValue={restaurant.plano??'PDV'}><option value="CARDAPIO_QR">Cardápio QR</option><option value="PDV">FoodLive PDV</option></select></label>
          <button disabled={busy}>Salvar plano</button>
        </form>
        <p>{[restaurant.tipo,restaurant.whatsapp,restaurant.criado_em&&new Date(restaurant.criado_em).toLocaleDateString('pt-BR')].filter(Boolean).join(' · ')||'Dados comerciais a configurar'}</p>
        <p><a href={'/r/'+restaurant.slug}>Abrir página da equipe</a></p>
        <button className={restaurant.ativo?'ghost admin-danger':'ghost'} disabled={busy} onClick={()=>execute(async()=>{
          const motivo=window.prompt('Informe o motivo para '+(restaurant.ativo?'suspender':'reativar')+' '+restaurant.nome); if(!motivo)throw new Error('Alteração cancelada.');
          await rpc('plataforma_alterar_acesso',{p_id:restaurant.id,p_ativo:!restaurant.ativo,p_justificativa:motivo});
        })}>{restaurant.ativo?'Suspender restaurante':'Ativar restaurante'}</button>
      </div>}
    </section>}
    {page==='activity'&&<>
      <dl className="admin-metrics" aria-label="Indicadores da plataforma" aria-busy={loading}>
        {metrics.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{typeof value==='number'?value.toLocaleString('pt-BR'):value}</dd></div>)}
      </dl>
      <section>
        <h2>Auditoria administrativa</h2>
        {loading&&<p role="status">Carregando auditoria…</p>}
        {!loading&&metricsReady&&audit.length===0&&<p className="admin-empty">Nenhuma alteração registrada.</p>}
        {audit.map(a=><article key={a.id}><span>{a.acao} · {a.tabela} · {restaurants.find(r=>r.id===a.restaurante_id)?.nome??'Plataforma'}</span><time dateTime={a.criado_em}>{new Date(a.criado_em).toLocaleString('pt-BR')}</time></article>)}
      </section>
    </>}
  </div>;
}


