import { SlidingTabs, TextState } from './Motion';
﻿import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient } from '@supabase/supabase-js';
import type { Session } from '@supabase/supabase-js';
import { managesTeam } from './permissions';
import Admin from './Admin';
import Operation from './Operation';
import { Onboarding, type Restaurant } from './Management';
import { lazy, Suspense, useRef } from 'react';
const PlatformPage=lazy(()=>import('./PlatformAdmin').then(module=>({default:module.PlatformPage})));
const Presentation=lazy(()=>import('./Presentation'));
const FiscalSettings=lazy(()=>import('./FiscalSettings').then(module=>({default:module.FiscalSettings})));
import { configurePush } from './push';
import { Install } from './Install';
import { clearLocalAccess, readLocal, writeLocal } from './offline';
import { AppShell, Icon, PasswordInput, Skeleton, ThemeButton } from './Design';
import type { Destination } from './Design';
import { Dashboard } from './Dashboard';
import { DailySales } from './DailySales';
import { TeamPerformance } from './TeamPerformance';
import { Tables } from './Comandas';
import { CashDesk } from './CashDesk';
import { PlatformMfa } from './PlatformMfa';
import { AccessManagement } from './AccessManagement';
import { RoleGuide } from './RoleGuide';
import { ViewRecovery } from './ViewRecovery';
import { useTheme } from './useTheme';
import { watchChanges } from './realtime';
import './style.css';
import './premium.css';
import './login.css';
import './responsive.css';

if(location.pathname==='/'){
  const query=new URLSearchParams(location.search);
  const fragment=new URLSearchParams(location.hash.slice(1));
  const legacyApp=location.hash.startsWith('#/');
  const authReturn=['code','access_token','error','error_code'].some(key=>query.has(key)||fragment.has(key));
  if(legacyApp||authReturn)history.replaceState(history.state,'','/entrar'+location.search+location.hash);
}
const isPresentation=()=>/^\/(?:apresentacao\/?)?$/.test(location.pathname);
const qrToken=/^\/mesa\/([a-f0-9-]{36})\/?$/i.exec(location.pathname)?.[1];
const QrMenu=lazy(()=>import('./QrMenu'));
const QrAdmin=lazy(()=>import('./QrAdmin').then(module=>({default:module.QrAdmin})));
const configuredClient = (()=>{
  try { return createClient(import.meta.env.VITE_SUPABASE_URL,import.meta.env.VITE_SUPABASE_ANON_KEY,
    qrToken?{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:'foodlive-public-menu'}}:undefined); }
  catch { return undefined; }
})();
const db = configuredClient!;
const origin = location.origin;
const teamSlug = /^\/r\/([a-z0-9-]+)\/?$/.exec(location.pathname)?.[1];
const platform = /^\/plataforma\/?$/.test(location.pathname);
type Identity = { id: string; restaurante_id: string | null; perfil: string; nome?: string;pode_gerenciar_equipe?:boolean;exigir_troca_senha?:boolean };
type Access = { identity: Identity | null; restaurants: Restaurant[]; state: string };
type Mode = 'home'|'login'|'team'|'recover'|'reset'|'terms'|'privacy';
const initial: Mode = platform || teamSlug ? 'team' : location.pathname==='/termos' ? 'terms' : location.pathname==='/privacidade' ? 'privacy' : 'home';
const loginGallery = [
  'Tigela com legumes frescos', 'Salada com verduras e legumes', 'Alimentos preparados na grelha',
  'Salão de restaurante', 'Sobremesa', 'Pizza', 'Prato de massa com ervas',
  'Massa servida à mesa', 'Cozinha em operação',
].map((alt, index) => ({ alt, imgUrl: `/login-carousel/${index}.jpg` }));
const val = (f: FormData,key: string) => String(f.get(key)??'').trim();
const messageOf = (error: unknown) => error && typeof error==='object' && 'message' in error ? String(error.message) : String(error);

function LoginGallery() {
  const [slide,setSlide]=useState(0);
  const count=loginGallery.length;
  const photo=loginGallery[(slide+3)%count];
  return <section className="private-login-hero" aria-label="Galeria do restaurante" aria-roledescription="carrossel">
    <img key={slide} className="login-photo" src={photo.imgUrl} alt={photo.alt}/>
    <div className="login-caption">
      <h1>Do salão<br/>ao caixa<span>.</span></h1>
      <p>Mesas, pedidos e pagamentos em um só lugar.</p>
    </div>
    <div className="photo-controls">
      <button type="button" aria-label="Imagem anterior" onClick={()=>setSlide((slide+count-1)%count)}><Icon name="chevron"/></button>
      <button type="button" aria-label="Próxima imagem" onClick={()=>setSlide((slide+1)%count)}><Icon name="chevron"/></button>
      <span aria-live="polite" aria-atomic="true"><span className="photo-description">{photo.alt}, </span>{String(slide+1).padStart(2,'0')} / {String(count).padStart(2,'0')}</span>
    </div>
  </section>;
}

function App() {
  const [loginRequested,setLoginRequested]=useState(()=>
    location.pathname==='/entrar' && new URLSearchParams(location.search).get('login')==='1' && !location.hash
  );
  function finishLogin(){
    if(!loginRequested)return;
    const url=new URL(location.href);
    url.searchParams.delete('login');
    history.replaceState(history.state,'',url);
    setLoginRequested(false);
  }
  const [mode,setMode]=useState<Mode>(initial);
  const [access,setAccess]=useState<Access>();
  const [session,setSession]=useState<Session|null>(null);
  const accessRequest=useRef(0);
  const accessInFlight=useRef<{token:string;promise:Promise<boolean|undefined>}|undefined>(undefined);
  const cachedIdentity=useRef<{id:string;restaurante_id:string|null}|null>(null);
  const [ready,setReady]=useState(false);
  const [busy,setBusy]=useState(false);
  const actionPending=useRef(false);
  const [passwordSaved,setPasswordSaved]=useState(false);
  const [loginCoolingDown,setLoginCoolingDown]=useState(false);
  useEffect(()=>{
    if(!loginCoolingDown)return;
    const timer=window.setTimeout(()=>setLoginCoolingDown(false),60000);
    return ()=>clearTimeout(timer);
  },[loginCoolingDown]);
  const [message,setMessage]=useState('');
  const workspaceFromHash=()=>location.hash.startsWith('#/')&&location.hash!=='#/notices'?location.hash.slice(2):platform?'platform-overview':'overview';
  const [workspaceState,setWorkspace]=useState(workspaceFromHash);
  const workspaceMain=useRef<HTMLElement>(null);
  useEffect(()=>{
    const main=workspaceMain.current;
    if(!main?.animate || matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const transition=main.animate([{opacity:.45},{opacity:1}],{duration:190,easing:'ease-out'});
    return ()=>transition.cancel();
  },[workspaceState]);
  const [selectedTable,setSelectedTable]=useState('');
  const [settingsView,setSettingsView]=useState<'dados'|'assistente'|'fiscal'>('dados');
  function navigate(id:string){
    setWorkspace(id);
    if(location.hash!=='#/'+id)history.pushState(null,'','#/'+id);
  }
  useEffect(()=>{
    const restore=()=>{if(!location.hash||location.hash.startsWith('#/'))setWorkspace(workspaceFromHash());};
    addEventListener('popstate',restore);return()=>removeEventListener('popstate',restore);
  },[]);
  const {theme,toggleTheme}=useTheme();
  const [logo,setLogo]=useState('');


  function load(current: Session|null, fresh=false){
    if(current&&!fresh&&accessInFlight.current?.token===current.access_token)return accessInFlight.current.promise;
    const promise=loadIdentity(current).finally(()=>{
      if(accessInFlight.current?.promise===promise)accessInFlight.current=undefined;
    });
    accessInFlight.current=current?{token:current.access_token,promise}:undefined;
    return promise;
  }
  async function loadIdentity(current: Session | null) {
    const request=++accessRequest.current;
    const isCurrent=()=>request===accessRequest.current;
    setSession(current);
    if (!current) {
      setAccess(undefined);
      const cached=cachedIdentity.current;cachedIdentity.current=null;
      if(cached)await clearLocalAccess(cached.id,cached.restaurante_id);
      return;
    }
    const key = 'acesso/'+current.user.id;
    if (!navigator.onLine) {
      if (current.expires_at && current.expires_at*1000>Date.now()) {
        const local=await readLocal<Access>(key);
        if(isCurrent()){
          if(local?.identity)cachedIdentity.current=local.identity;
          setAccess(local?.identity?.perfil==='GARCOM' ? local : undefined);
        }
      }else setAccess(undefined);
      return;
    }
    const {data,error,status}=await db.rpc('identidade');
    if(!isCurrent())return;
    if (error) {
      if(status!==0&&status!==429&&status<500)setAccess(undefined);
      if(error.code==='PGRST202') throw new Error('A API do Supabase não encontrou a função identidade(). Confira as migrações do projeto configurado.');
      throw error;
    }
    const identity=(data?.[0]??null) as Identity|null;
    const previous=cachedIdentity.current;
    if(previous&&(previous.id!==identity?.id||previous.restaurante_id!==identity?.restaurante_id)){
      await clearLocalAccess(previous.id,previous.restaurante_id);
      if(!isCurrent())return;
    }
    cachedIdentity.current=identity;
    if (!identity) {
      setAccess(undefined);
      const pending=await db.rpc('senha_inicial_pendente');
      if(!isCurrent())return;
      if(pending.error)throw pending.error;
      if(pending.data){setMode('reset');await writeLocal(key,null);return;}
      const result=await db.rpc('estado_acesso');
      if(!isCurrent())return;
      if (result.error) throw result.error;
      setAccess({identity:null,restaurants:[],state:result.data});
      await writeLocal(key,null);
      return;
    }
    const [restaurants,profile]=await Promise.all([db.from('restaurantes').select('*').order('nome'),db.from('usuarios').select('nome,pode_gerenciar_equipe,exigir_troca_senha').eq('id',identity.id).maybeSingle()]);
    if(!isCurrent())return;
    if (restaurants.error||profile.error) throw restaurants.error??profile.error;
    const next={identity:{...identity,nome:profile.data?.nome,pode_gerenciar_equipe:profile.data?.pode_gerenciar_equipe??false,exigir_troca_senha:profile.data?.exigir_troca_senha??false},restaurants:restaurants.data as Restaurant[],state:'ATIVO'};
    setAccess(next);
    if(profile.data?.exigir_troca_senha)setMode('reset');
    await writeLocal(key,identity.perfil==='GARCOM'?next:null).catch(()=>{});
    return true;
  }
  useEffect(()=>{
    let generation=0;
    let timer: ReturnType<typeof setTimeout>;
    const {data:{subscription}}=db.auth.onAuthStateChange((event,current)=>{
      if(event==='PASSWORD_RECOVERY') setMode('reset');
      if(event==='SIGNED_OUT') {accessRequest.current++;accessInFlight.current=undefined;setPasswordSaved(false);setAccess(undefined);setSession(null);}
      const attempt=++generation;
      clearTimeout(timer);
      timer=setTimeout(()=>{
        if(attempt===generation) void load(current).catch(error=>setMessage(messageOf(error))).finally(()=>setReady(true));
      },0);
    });
    const online=()=>{void db.auth.getSession().then(({data})=>load(data.session)).catch(error=>setMessage(messageOf(error)));};
    window.addEventListener('online',online);
    return ()=>{generation++;clearTimeout(timer);subscription.unsubscribe();window.removeEventListener('online',online);};
  },[]);
  const sessionUser=session?.user.id;
  const sessionRestaurant=access?.identity?.restaurante_id;
  useEffect(()=>{
    if(!sessionUser)return;
    const sources=[{table:'usuarios',filter:`id=eq.${sessionUser}`}];
    if(sessionRestaurant)sources.push({table:'restaurantes',filter:`id=eq.${sessionRestaurant}`});
    let current=true;
    const stop=watchChanges(db,sessionRestaurant??sessionUser,sources,async()=>{
      const {data,error}=await db.auth.getSession();
      if(!current)return;
      if(error)throw error;
      await load(data.session);
    },error=>setMessage(messageOf(error)),true);
    return ()=>{current=false;stop();};
  },[sessionUser,sessionRestaurant]);
  async function run(work:()=>Promise<void>) {
    if(actionPending.current)return;
    actionPending.current=true;
    setBusy(true);setMessage('');
    try {await work();}catch(error){setMessage(messageOf(error));}finally{actionPending.current=false;setBusy(false);}
  }
  function submit(event:FormEvent<HTMLFormElement>,work:(data:FormData)=>Promise<void>){
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    void run(()=>work(data));
  }
  function nav(next:Mode){setMode(next);setMessage('');}
  async function confirmNewPassword(){
    const {data,error}=await db.auth.getSession();
    if(error)throw error;
    if(!data.session){
      setPasswordSaved(false);nav(initial);setMessage('Entre novamente com a senha nova.');
      return;
    }
    if(!await load(data.session,true))throw new Error('Senha salva. Tente validar o acesso novamente.');
    setPasswordSaved(false);nav(initial);setMessage('Senha atualizada.');
  }
  async function auth(f:FormData) {
    if(loginCoolingDown&&mode!=='recover')return;
    if(loginRequested&&!ready)throw new Error('Validando a sessão. Aguarde um instante e tente novamente.');
    const password=String(f.get('senha')??'');
    const login=val(f,'login').toLowerCase();
    const email=platform&&login.includes('@') ? login : mode==='team'
      ? login+'@'+(platform?'plataforma':teamSlug??val(f,'slug').toLowerCase())+'.interno'
      : val(f,'email').toLowerCase();
    if (mode==='recover'){
      const {error}=await db.auth.resetPasswordForEmail(email,{redirectTo:origin+'/'});
      if(error?.status===429)throw new Error('Aguarde alguns minutos antes de tentar recuperar a senha novamente.');
      if(error&&(!error.status||error.status>=500))throw new Error('Não foi possível solicitar a recuperação. Tente novamente.');
      setMessage('Se a conta estiver cadastrada, você receberá o link de recuperação.');
    } else {
      if(loginRequested&&session){
        if(!window.confirm('Já há uma conta conectada. Sair dela neste dispositivo para iniciar outro acesso?'))return;
        if(!await closeSession('local'))return;
      }
      const {data,error}=await db.auth.signInWithPassword({email,password});
      if(error?.status===429){
        setLoginCoolingDown(true);
        throw new Error('Muitas tentativas de acesso. Aguarde pelo menos um minuto antes de tentar novamente.');
      }
      if(error)throw new Error(error.status&&error.status<500?'Confira o usuário e a senha.':'Não foi possível entrar. Verifique a conexão e tente novamente.');
      await load(data.session);
      finishLogin();
    }
  }
  const i=access?.identity;
  const restaurant=access?.restaurants.find(r=>r.id===i?.restaurante_id);
  const owner=i?.perfil==='PROPRIETARIO';
  const basic=owner&&restaurant?.plano==='CARDAPIO_QR';
  const workspace=basic&&!['qr','products','categories','extras','table-setup','sectors'].includes(workspaceState)?'products':workspaceState;
  const manager=owner||i?.perfil==='GERENTE';
  const canManageTeam=!basic&&managesTeam(i?.perfil,i?.pode_gerenciar_equipe);
  const wrongRoute=(platform&&i?.perfil!=='SUPER_ADMIN')||(teamSlug&&restaurant?.slug!==teamSlug);
  const superAdmin=i?.perfil==='SUPER_ADMIN';
  const chooseAccount=loginRequested&&!!session&&!!i&&mode!=='reset';
  const allowed=!chooseAccount&&!!i&&!wrongRoute&&mode!=='reset'&&mode!=='terms'&&mode!=='privacy';
  const cash=i?.perfil==='CAIXA'||i?.perfil==='BALCAO';
  const canReceive=cash||owner;
  const cashWorkspace=['cash','orders','history','new-order'].includes(workspace)?workspace:'tables';
  const active=superAdmin?workspace:cash?(cashWorkspace==='new-order'?'tables':cashWorkspace):workspace==='new-order'?'tables':workspace==='table-setup'||workspace==='sectors'?'setup':['categories','extras'].includes(workspace)?'products':workspace;
  const destinations:Destination[]=superAdmin?[
    {id:'platform-overview',label:'Visão geral',icon:'dashboard',group:'Plataforma'},
    {id:'restaurants',label:'Restaurantes',icon:'tables',group:'Plataforma'},
    {id:'users',label:'Usuários e acessos',icon:'people',group:'Plataforma'},
    {id:'monthly',label:'Mensalidades',icon:'chart',group:'Financeiro'},
    {id:'receipts',label:'Recebimentos',icon:'check',group:'Financeiro'},
    {id:'dues',label:'Pendências financeiras',icon:'clock',group:'Financeiro'},
    {id:'financial-reports',label:'Relatórios financeiros',icon:'chart',group:'Financeiro'},
    {id:'support',label:'Suporte',icon:'bell',group:'Gerenciamento'},
    {id:'audit',label:'Auditoria',icon:'list',group:'Gerenciamento'},
    {id:'health',label:'Saúde do sistema',icon:'panel',group:'Gerenciamento'},
      {id:'installation',label:'Instalação de clientes',icon:'settings',group:'Gerenciamento'},
    {id:'settings',label:'Configurações gerais',icon:'settings',group:'Gerenciamento'},
  ]:basic?[
    {id:'products',label:'Cardápio',icon:'menu',group:'Restaurante'},
    {id:'qr',label:'QR das mesas',icon:'tables',group:'Restaurante'},
    {id:'table-setup',label:'Cadastro de mesas',icon:'tables',group:'Restaurante'},
    {id:'sectors',label:'Setores e ambientes',icon:'settings',group:'Restaurante'},
  ]:[
    ...(!cash?[
      {id:'overview',label:'Visão geral',icon:'dashboard',group:'Principal'},
      {id:'tables',label:'Comandas',icon:'tables',group:'Restaurante'},
      {id:'products',label:'Cardápio',icon:'menu',group:'Restaurante'},
      ...(canManageTeam?[{id:'staff',label:'Funcionários',icon:'people' as const,group:'Restaurante'}]:[]),
      ...(owner?[{id:'team-performance',label:'Desempenho da equipe',icon:'chart' as const,group:'Restaurante'}]:[]),
      {id:'sales',label:'Vendas',icon:'chart',group:'Restaurante'},
    ] as Destination[]:[]),
    ...(cash?[
      {id:'tables',label:'Comandas',icon:'tables',group:'Caixa'},
      {id:'orders',label:i?.perfil==='BALCAO'?'Retirada de pedidos':'Pedidos prontos',icon:i?.perfil==='BALCAO'?'counter':'orders',group:'Caixa'},
      {id:'cash',label:'Recebimentos',icon:'chart',group:'Caixa'},
      {id:'history',label:'Histórico',icon:'orders',group:'Caixa'},
    ] as Destination[]:[]),
    ...(owner?[
      {id:'qr',label:'QR das mesas',icon:'tables',group:'Restaurante'},
      {id:'cash',label:'Recebimentos',icon:'chart',group:'Caixa'},
      {id:'history',label:'Histórico de comandas',icon:'orders',group:'Caixa'},
    ] as Destination[]:[]),
    ...(manager&&!owner?[{id:'cash',label:'Fechamento de turno',icon:'chart' as const,group:'Caixa'}]:[]),
    ...(owner?[{id:'setup',label:'Configurações',icon:'settings' as const,group:'Restaurante'}]:[]),
  ];
  const catalogPages:Record<string,string>={products:'produtos',categories:'categorias',extras:'grupos_adicionais',sectors:'setores','table-setup':'mesas'};
  const catalogTab=catalogPages[workspace];
  useEffect(()=>{
    let current=true;
    setLogo('');
    if(restaurant?.logo)void db.storage.from('cardapio').createSignedUrl(restaurant.logo,3600)
      .then(({data})=>{if(current)setLogo(data?.signedUrl??'');});
    return ()=>{current=false;};
  },[restaurant?.logo]);
  async function reload(){await load(session);}

  async function closeSession(scope:'local'|'global'){
      if(session&&i?.restaurante_id){
        const pending=await readLocal<unknown[]>(i.restaurante_id+'/'+session.user.id+'/fila').catch(()=>undefined);
        if(pending?.length&&!window.confirm('Existem pedidos pendentes neste aparelho. Sair agora e descartar essa fila local?'))return false;
      }
      if(navigator.onLine&&'PushManager' in window)await configurePush(db,false).catch(()=>undefined);
      const {error}=await db.auth.signOut({scope});if(error)throw error;
      setSession(null);setAccess(undefined);setWorkspace('overview');
      return true;
  }
  function signOut(scope:'local'|'global'='local'){
    void run(async()=>{
      if(await closeSession(scope))nav(initial);
    });
  }
  function shareTeam(){
    if(!restaurant)return;
    void run(async()=>{
      const endpoint=import.meta.env.VITE_PUBLIC_APP_URL||(location.protocol==='https:'?origin:'');
      if(!endpoint)throw new Error('Use o endereço HTTPS publicado para compartilhar o acesso da equipe.');
      const destination=new URL(endpoint);
      if(destination.protocol!=='https:')throw new Error('Configure um endereço HTTPS para o acesso da equipe.');
      const url=new URL('/r/'+restaurant.slug,destination).href;
      if(navigator.share&&navigator.canShare?.({url})){
        try{await navigator.share({title:'Acesso da equipe · '+restaurant.nome,url});return;}
        catch(error){if(error instanceof DOMException&&error.name==='AbortError')return;}
      }
      await navigator.clipboard.writeText(url);
      setMessage('Link da equipe copiado.');
    });
  }
  const roleNames:Record<string,string>={SUPER_ADMIN:'Super-admin',PROPRIETARIO:'Proprietário',GERENTE:'Gerente',GARCOM:'Garçom',COZINHA:'Cozinha',BAR:'Bar',BALCAO:'Balcão',CAIXA:'Caixa'};
  const profileName=i?.nome||roleNames[i?.perfil??'']||'Minha conta';
  const initials=profileName.trim().split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase();
  const profileMenu=useRef<HTMLDetailsElement>(null);
  const profile=session&&<details className="profile-menu" ref={profileMenu}>
    <summary aria-label="Menu da conta" title={profileName}>{initials}</summary>
    <div className="t-dropdown" data-origin="top-right"><strong>{profileName}</strong>{i&&<small>{roleNames[i.perfil]??i.perfil}</small>}
      <button className="ghost" onClick={()=>{profileMenu.current?.removeAttribute('open');nav('reset');}}><Icon name="lock"/>Alterar senha</button>
      {manager&&!basic&&<button className="ghost" onClick={()=>{profileMenu.current?.removeAttribute('open');shareTeam();}}><Icon name="people"/>Compartilhar acesso da equipe</button>}
      <Install/>
      <button className="ghost" disabled={busy} onClick={()=>signOut()}>Sair deste dispositivo</button>
      <button className="ghost" disabled={busy} onClick={()=>{if(window.confirm('Encerrar suas sessões em todos os dispositivos?'))signOut('global');}}>Sair de todos os dispositivos</button>
    </div>
  </details>;
  const alert=message&&<p role="status" className="notice app-feedback">{message}</p>;
  const operationView=workspace==='history'?'Histórico':workspace==='orders'||workspace==='kitchen'?'Fila':'Mesas';
  const operated=!!restaurant&&!!i&&(!(manager||cash)||['orders','kitchen','new-order'].includes(workspace));
  const primaryLogo=<a className="brand" href="/"><img src="/foodlive-mark.svg" alt=""/>Food<span>Live</span></a>;

  function renderAccess(){
    if(!ready&&!loginRequested)return <Skeleton label="Validando acesso…"/>;
    if(mode==='reset'&&session)return <section className="formcard auth-reset"><h1>{passwordSaved?'Validar acesso':'Nova senha'}</h1>{passwordSaved?
      <><p>A senha nova foi salva. Valide seu acesso para continuar.</p><button disabled={busy} onClick={()=>void run(confirmNewPassword)}>Validar acesso</button></>:<form onSubmit={e=>submit(e,async f=>{
      if(loginCoolingDown)return;
      if(f.get('senha')!==f.get('confirmar'))throw new Error('As senhas não coincidem.');
      const {error}=await db.auth.updateUser({password:String(f.get('senha'))});
      if(error?.status===429){
        setLoginCoolingDown(true);throw new Error('Muitas tentativas de troca de senha. Aguarde pelo menos um minuto e tente novamente.');
      }
      if(error)throw error;
      setPasswordSaved(true);
      await confirmNewPassword();
    })}><label>Nova senha<PasswordInput minimum={8} autocomplete="new-password"/></label><label>Confirmar senha<PasswordInput name="confirmar" minimum={8} autocomplete="new-password"/></label><button disabled={busy||loginCoolingDown}><TextState text={busy?'Salvando…':loginCoolingDown?'Aguarde para tentar de novo':'Salvar senha'}/></button></form>}</section>;
    if(mode==='terms'||mode==='privacy')return <section><h1>{mode==='terms'?'Termos de uso':'Política de privacidade'}</h1><p>Documento aguardando publicação pelo responsável pelo FoodLive.</p><a href="/">Voltar ao início</a></section>;
    if(session&&access?.state==='MFA_OBRIGATORIO')return <PlatformMfa db={db} onVerified={async()=>{
      const {data,error}=await db.auth.getSession();
      if(error)throw error;
      await load(data.session);
    }}/>;
    if(session&&!i&&!loginRequested)return <section className="formcard"><h1>Acesso ao FoodLive</h1><p>{access?.state==='PLANO_SEM_PDV'?'O restaurante está no plano Cardápio QR.':access?.state==='SUSPENSO'?'O restaurante está suspenso.':access?.state==='INATIVO'?'Seu acesso está inativo.':!navigator.onLine?'Conecte-se para validar a sessão.':!access?'Não foi possível validar o acesso. Tente novamente.':platform?'Use uma conta autorizada a acessar a plataforma.':'Solicite acesso ao administrador do FoodLive.'}</p></section>;
    if(i&&wrongRoute)return <section><h1>Acesso restrito</h1><p>Use o endereço correspondente ao seu perfil.</p><a href={superAdmin?'/plataforma':'/entrar'}>Abrir minha área</a></section>;
    const teamEntry=!!teamSlug&&mode==='team';
    return <div className={teamEntry?'private-login team-entry':'private-login'}>
      {!teamEntry&&<LoginGallery/>}
      <section className="formcard private-login-card">
        <div key={mode} className="login-heading">{!teamEntry&&<span><Icon name="lock" size={16}/>Acesso privado</span>}<h2>{mode==='recover'?'Recupere sua senha':platform?'Painel do administrador':mode==='team'?'Acesso da equipe':'Entrar no FoodLive'}</h2></div>
        <p>{teamEntry?teamSlug:mode==='recover'?'Informe o e-mail cadastrado.':mode==='team'||platform?'Use a conta fornecida pelo administrador.':'Use seu e-mail e senha para acessar o painel.'}</p>
        <form onSubmit={e=>submit(e,auth)}>
          {mode==='team'?<>{!platform&&!teamSlug&&<label>Restaurante<input name="slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" required/></label>}<label>{platform?'Usuário ou e-mail do Super-admin':'Usuário'}<input name="login" required autoComplete="username" autoCapitalize="none" spellCheck={false}/></label></>:<label>E-mail<input name="email" type="email" placeholder="voce@restaurante.com" required autoComplete="email"/></label>}
          {mode!=='recover'&&<label>Senha<PasswordInput/></label>}
          {!platform&&mode!=='recover'&&mode!=='team'&&<button type="button" className="text-button recovery-link" onClick={()=>nav('recover')}>Esqueci minha senha</button>}
          <button disabled={busy||(loginCoolingDown&&mode!=='recover')}><TextState text={busy?'Processando…':mode==='recover'?'Enviar link':loginCoolingDown?'Aguarde para tentar de novo':'Entrar'}/></button>
        </form>
        {chooseAccount&&<button type="button" className="ghost session-resume" disabled={busy} onClick={finishLogin}>
          Continuar no painel como {profileName}
        </button>}
        {!platform&&!teamEntry&&<nav className="auth-nav" aria-label="Tipo de acesso">
          {mode!=='login'&&mode!=='home'&&<button className="text-button" onClick={()=>nav('login')}>{mode==='recover'?'Voltar ao login':'Acesso do proprietário'}</button>}
          {mode!=='team'&&mode!=='recover'&&<button className="text-button" onClick={()=>nav('team')}><Icon name="people"/>Acesso da equipe<Icon name="chevron" size={16}/></button>}
        </nav>}
      </section>
    </div>;
  }

  if(allowed&&(superAdmin||manager||cash)){
    return <><a className="skip-link" href="#conteudo">Pular para o conteúdo</a>
      <AppShell name={restaurant?.nome??'FoodLive'} identity={roleNames[i!.perfil]} logo={logo} items={destinations} active={active} select={navigate} theme={theme} toggle={toggleTheme} profile={profile}>
        <main ref={workspaceMain} id="conteudo" className="shell-main" tabIndex={-1}>{alert}{!basic&&workspace!=='new-order'&&workspace!=='qr'&&<RoleGuide role={i!.perfil} label={roleNames[i!.perfil]}/>}<ViewRecovery resetKey={workspace}>
          {superAdmin?<Suspense fallback={<Skeleton/>}><PlatformPage key={workspace} page={workspace} db={db} restaurants={access!.restaurants} reload={reload}/></Suspense>:restaurant&&i&&<>
            {owner&&workspace==='qr'&&<Suspense fallback={<Skeleton label="Carregando QR das mesas…"/>}><QrAdmin key={restaurant.id} db={db} restaurant={restaurant}/></Suspense>}
            {manager&&workspace==='overview'&&<>
              {owner&&restaurant.onboarding_etapa!==null&&restaurant.onboarding_etapa<8&&<aside className="setup-banner"><div><strong>Configuração inicial</strong><p>Continue a preparação do restaurante de onde parou.</p></div><button className="ghost" onClick={()=>{setSettingsView('assistente');navigate('setup');}}>Continuar</button></aside>}
              <Dashboard db={db} rid={restaurant.id} timezone={restaurant.fuso??'America/Sao_Paulo'} onTable={id=>{setSelectedTable(id);navigate('tables');}}/>
            </>}
            {workspace==='sales'&&manager&&<DailySales key={restaurant.id} db={db} rid={restaurant.id} timezone={restaurant.fuso??'America/Sao_Paulo'}/>}
            {workspace==='team-performance'&&owner&&!basic&&<TeamPerformance key={restaurant.id} db={db} rid={restaurant.id} timezone={restaurant.fuso??'America/Sao_Paulo'}/>}
            {workspace==='staff'&&canManageTeam&&<AccessManagement key={restaurant.id} db={db} restaurant={restaurant} owners={[]} onChange={reload}
              actorRole={i.perfil as 'PROPRIETARIO'|'GERENTE'} canManageTeam={canManageTeam}/>}
            {(canReceive||manager)&&workspace==='cash'&&<CashDesk db={db} rid={restaurant.id} canOperate={canReceive} canAuthorizeHandoff={manager} onTables={id=>{setSelectedTable(id??'');navigate('tables');}}/>}
            {((cash&&cashWorkspace==='tables')||manager&&workspace==='tables'||canReceive&&workspace==='history')&&<>
              {manager&&<nav className="task-nav" aria-label="Acompanhamento de comandas"><button className="ghost" onClick={()=>navigate('orders')}>Pedidos</button><button className="ghost" onClick={()=>navigate('kitchen')}>Produção</button></nav>}
              {cash&&cashWorkspace==='tables'&&<nav className="task-nav" aria-label="Acompanhamento de comandas"><button className="ghost" onClick={()=>navigate('orders')}>Pedidos prontos</button></nav>}
              <Tables key={workspace} db={db} rid={restaurant.id} restaurantName={restaurant.nome} canManage={manager} canReceive={canReceive} historyOnly={workspace==='history'} initialTable={workspace==='history'?undefined:selectedTable} onCash={()=>navigate('cash')} onOrder={id=>{setSelectedTable(id);navigate('new-order');}}/>
            </>}
            {workspace==='setup'&&owner&&<>
              <SlidingTabs className="task-nav settings-nav" label="Configurações do restaurante">
                <button className={settingsView==='dados'?'':'ghost'} aria-pressed={settingsView==='dados'} onClick={()=>setSettingsView('dados')}>Dados e operação</button>
                <button className={settingsView==='assistente'?'':'ghost'} aria-pressed={settingsView==='assistente'} onClick={()=>setSettingsView('assistente')}>Configuração inicial</button>
                <button className={settingsView==='fiscal'?'':'ghost'} aria-pressed={settingsView==='fiscal'} onClick={()=>setSettingsView('fiscal')}>Nota fiscal e impressão</button>
                <button className="ghost" onClick={()=>navigate('table-setup')}>Mesas</button>
                <button className="ghost" onClick={()=>navigate('sectors')}>Setores e ambientes</button>
              </SlidingTabs>
              {settingsView==='assistente'?<Onboarding db={db} restaurant={restaurant} reload={reload}
                openAdmin={tab=>navigate(tab==='usuarios'?'staff':Object.keys(catalogPages).find(page=>catalogPages[page]===tab)??'products')}/>
                :settingsView==='fiscal'?<Suspense fallback={<Skeleton/>}><FiscalSettings key={restaurant.id} db={db} restaurantId={restaurant.id}/></Suspense>
                :<Admin db={db} rid={restaurant.id} owner={owner} initialTab="config" fixedTab/>}
            </>}
            {manager&&catalogTab&&<>
              {!basic&&['table-setup','sectors'].includes(workspace)&&<button className="text-button" onClick={()=>navigate('setup')}>← Configurações</button>}
              {['products','categories','extras'].includes(workspace)&&<SlidingTabs className="task-nav" label="Cardápio">{[['products','Produtos'],['categories','Categorias'],['extras','Adicionais']].map(([id,label])=><button key={id} className={workspace===id?'':'ghost'} aria-pressed={workspace===id} onClick={()=>navigate(id)}>{label}</button>)}</SlidingTabs>}
              <Admin key={catalogTab} db={db} rid={restaurant.id} owner={owner} initialTab={catalogTab} fixedTab startCreating={workspace==='table-setup'}/>
            </>}
            {(manager||cash)&&workspace!=='tables'&&operated&&(workspace!=='new-order'||!selectedTable)&&<button className="text-button" onClick={()=>navigate('tables')}>← Voltar às comandas</button>}
            {(manager||cash)&&operated&&<Operation key={i.id+workspace} db={db} actor={{...i,restaurante_id:restaurant.id}} delay={restaurant.limite_atraso}
              initialView={operationView} kitchenMode={workspace==='kitchen'} selectedTable={workspace==='new-order'?selectedTable:undefined}
              onBackToTables={workspace==='new-order'?()=>navigate('tables'):undefined}
              orderTools={<ThemeButton theme={theme} toggle={toggleTheme}/>}
              onOpenTable={id=>{setSelectedTable(id);navigate('tables');}}/>}
          </>}
        </ViewRecovery></main>
      </AppShell>
    </>;
  }

  return <>
    <a className="skip-link" href="#conteudo">Pular para o conteúdo</a>
    <header className="standalone-header">{primaryLogo}<div className="toolbar-actions"><ThemeButton theme={theme} toggle={toggleTheme}/>{profile??<details className="profile-menu"><summary aria-label="Configurações do aplicativo"><Icon name="settings"/></summary><div className="t-dropdown" data-origin="top-right"><Install/></div></details>}</div></header>
    <main id="conteudo" tabIndex={-1} className={allowed&&operated&&i?.perfil==='GARCOM'?'waiter-main':undefined}>
      {alert}
      {allowed&&operated&&restaurant&&i?<><div className="page-title compact-title"><div><h1>{restaurant.nome}</h1></div></div>{i.perfil!=='GARCOM'&&<RoleGuide role={i.perfil} label={roleNames[i.perfil]}/>}
        <Operation key={i.id} db={db} actor={{...i,restaurante_id:restaurant.id}} delay={restaurant.limite_atraso} orderTools={<ThemeButton theme={theme} toggle={toggleTheme}/>} onProfile={()=>{
          if(profileMenu.current){profileMenu.current.open=true;profileMenu.current.querySelector('summary')?.focus();}
        }}/></>:renderAccess()}

    </main>
    {!(allowed&&i?.perfil==='GARCOM')&&!teamSlug&&<footer><strong>FoodLive</strong><a href="/">Conheça o FoodLive</a><a href="/termos">Termos de uso</a><a href="/privacidade">Privacidade</a></footer>}
  </>;
}
function Site(){
  const [presentation,setPresentation]=useState(isPresentation);
  useEffect(()=>{
    const restore=()=>setPresentation(isPresentation());
    window.addEventListener('popstate',restore);
    return ()=>window.removeEventListener('popstate',restore);
  },[]);
  function openLogin(){
    history.pushState(null,'','/entrar?login=1');
    window.scrollTo({top:0,behavior:'instant'});
    setPresentation(false);
  }
  return presentation
    ? <Suspense fallback={<Skeleton label="Carregando a apresentação…"/>}><Presentation onLogin={openLogin}/></Suspense>
    : configuredClient?qrToken?<Suspense fallback={<Skeleton label="Carregando cardápio…"/>}><QrMenu db={configuredClient} token={qrToken}/></Suspense>:<App/>:<main><section className="formcard" role="alert"><h1>FoodLive indisponível</h1><p>O endereço do banco de dados ou a chave pública estão faltando na publicação.</p></section></main>;
}

createRoot(document.getElementById('root')!).render(<ViewRecovery><Site/></ViewRecovery>);
