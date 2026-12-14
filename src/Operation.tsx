import { SlidingTabs, TextState } from './Motion';
import { focusForm } from './formFocus';
﻿import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Icon, Skeleton } from './Design';
import { BottomSheet } from './BottomSheet';
import { QrOrders } from './QrOrders';
import { configurePush } from './push';
import { readLocal, writeLocal, updateLocal } from './offline';
import { catalogKind } from './catalog-kind';
import type { CatalogKind } from './catalog-kind';
import './waiter.css';
import './order-entry.css';

type Id = { id: string; restaurante_id: string; perfil: string };
type Row = { id: string; nome: string };
type Product = Row & { direto_na_conta?:boolean; categoria_id: string; setor_id: string; descricao: string; foto: string; preco: number; disponivel: boolean };
type Group = Row & { produto_id: string; minimo: number; maximo: number; obrigatorio: boolean; ativo: boolean };
type Option = Row & { grupo_id: string; preco: number; disponivel: boolean };
type Line = { id: string; produto_id: string; preco: number; quantidade: number; observacoes: string; adicionais: {id: string; preco: number}[] };
type Pending = { p_id: string; p_atendimento: string; p_itens: Line[]; erro?: string; conferir?: boolean };
type Item = Row & { direto_na_conta?:boolean; pedido_id: string; setor_id: string; quantidade: number; status: string; observacoes: string; criado_em: string; preco: number; pedido_item_adicionais: (Row & {preco:number})[]; movimentacoes_itens: {novo:string;motivo:string|null;criado_em:string;usuario_id:string}[] };
type Order = { id: string; atendimento_id: string; garcom_id: string; origem?:'GARCOM'|'QR' };
type Service = { id: string; mesa_id: string; aberto_em:string; encerrado_em: string | null; garcom_responsavel_id?:string|null; pagamento_solicitado_em?:string|null };
type Notice = { id: string; tipo: string; lida_em: string | null; item_id: string|null; mesa_id?:string|null; criado_em: string | null };
type Snapshot = {
  mesas: (Row & {ativo: boolean})[]; setores: (Row & {ativo: boolean})[]; categorias: (Row & {ativo: boolean;tipo_cardapio?:CatalogKind|null})[];
  produtos: Product[]; grupos_adicionais: Group[]; opcoes_adicionais: Option[];
  atendimentos: Service[]; pedidos: Order[]; pedido_itens: Item[];
  notificacoes: Notice[];
  usuarios: (Row & {ativo: boolean; perfil?: string})[];
};
const empty: Snapshot = { mesas: [], setores: [], categorias: [], produtos: [], grupos_adicionais: [], opcoes_adicionais: [], atendimentos: [], pedidos: [], pedido_itens: [], notificacoes: [], usuarios: [] };
function orderId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const statusLabel:Record<string,string>={NOVO:'Recebido',PREPARANDO:'Em preparo',PRONTO:'Pronto',ENTREGUE:'Entregue',CANCELADO:'Cancelado',RECUSADO:'Recusado'};
const noticeLabel:Record<string,string>={NOVO:'Novo item',PRONTO:'Item pronto',RECUSADO:'Item recusado',ATRASO:'Item em atraso',CHAMADA_MESA:'Chamado de atendimento'};
const noticeDate=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short'});
const activeStages=['NOVO','PREPARANDO','PRONTO'];
const stageNames:Record<string,string>={NOVO:'A preparar',PREPARANDO:'Em preparo',PRONTO:'Prontos para entregar'};
const amount = (item:Item) => item.quantidade*(Number(item.preco)+(item.pedido_item_adicionais??[]).reduce((sum,extra)=>sum+Number(extra.preco),0));
const menuKinds=[{id:'TODOS',label:'Todos'},{id:'COMIDA',label:'Comidas'},{id:'BEBIDA',label:'Bebidas'}] as const;
const lineAmount = (line:Line) => line.quantidade*(Number(line.preco)+line.adicionais.reduce((sum,extra)=>sum+Number(extra.preco),0));
const terminal = (status: string) => ['ENTREGUE','CANCELADO','RECUSADO'].includes(status);
const errorText = (error: unknown) => error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error);

export default function Operation({db, actor, delay,initialView,kitchenMode=false,selectedTable,onOpenTable,onProfile,onBackToTables,orderTools}: { db: SupabaseClient; actor: Id; delay: number; initialView?:string;kitchenMode?:boolean;selectedTable?:string;onOpenTable?:(id:string)=>void;onProfile?:()=>void;onBackToTables?:()=>void;orderTools?:ReactNode }) {
  const { id, restaurante_id: rid, perfil } = actor;
  const manager = ['PROPRIETARIO','GERENTE'].includes(perfil);
  const waiterView = perfil==='GARCOM';
  const cashier = perfil==='BALCAO'||perfil==='CAIXA';
  const counter = perfil==='BALCAO';
  const waiter = manager || waiterView || cashier;
  const production = ['COZINHA','BAR'].includes(perfil);
  const key = rid + '/' + id;
  const mounted=useRef(false);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[key]);
  const [data, setData] = useState(empty);
  const [view, setView] = useState(initialView??(waiter ? 'Mesas' : 'Fila'));
  useEffect(()=>{if(initialView)setView(initialView);},[initialView]);
  const [layout,setLayout]=useState<'list'|'board'>(production||kitchenMode?'board':'list');
  const [orderSearch,setOrderSearch]=useState('');
  const [statusFilter,setStatusFilter]=useState('');
  const [onlyUnread,setOnlyUnread]=useState(false);
  const [sheet,setSheet]=useState<'cart'|'notices'|undefined>(()=>waiterView&&location.hash==='#/notices'?'notices':undefined);
  const [mesaFilter,setMesaFilter]=useState('');
  const [employeeFilter,setEmployeeFilter]=useState('');
  const [period,setPeriod]=useState('');
  const periodDays=useRef('');
  periodDays.current=period;
  const [loaded,setLoaded]=useState(false);
  const [fullscreen,setFullscreen]=useState(false);
  const screen=useRef<HTMLElement>(null);
  useEffect(()=>{
    const change=()=>setFullscreen(document.fullscreenElement===screen.current);
    document.addEventListener('fullscreenchange',change);
    return ()=>document.removeEventListener('fullscreenchange',change);
  },[]);
  const [connected, setConnected] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [message, setMessage] = useState('');
  const [service, setService] = useState('');
  useEffect(()=>{
    if(!selectedTable)return;
    let current=true;
    void db.rpc('abrir_atendimento',{p_mesa:selectedTable}).then(({data,error})=>{
      if(!current)return;
      if(error)setMessage(error.message);else setService(data);
    });
    return ()=>{current=false;};
  },[selectedTable,db]);
  const [cart, setCart] = useState<Line[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [restored, setRestored] = useState(false);
  const [product, setProduct] = useState<Product>();
  useEffect(()=>{
    if(!waiterView||!navigator.serviceWorker)return;
    const openCalls=(event:MessageEvent)=>{
      if(event.data?.tipo==='ABRIR_CHAMADOS'&&!product&&sheet!=='cart')setSheet('notices');
    };
    navigator.serviceWorker.addEventListener('message',openCalls);
    return ()=>navigator.serviceWorker.removeEventListener('message',openCalls);
  },[waiterView,product,sheet]);
  const [editingLine, setEditingLine] = useState<Line>();
  const savingDraft=useRef(false);
  const [reviewing,setReviewing]=useState('');
  const [filter, setFilter] = useState('');
  const [category, setCategory] = useState('');
  const [catalogLayout,setCatalogLayout]=useState<'cards'|'list'>(()=>{
    try{return localStorage.getItem('foodlive-order-layout')==='list'?'list':'cards';}
    catch{return 'cards';}
  });
  const [sector, setSector] = useState('');
  const [historyMesa,setHistoryMesa]=useState('');
  const [serverAvailable,setServerAvailable]=useState(false);
  const [photos, setPhotos] = useState<Record<string,string>>({});
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const previousProduction=useRef<Set<string>|undefined>(undefined);
  const lastNotice = useRef<string | null | undefined>(undefined);
  const syncing = useRef(false);
  const refreshing = useRef(false);
  const refreshQueued=useRef(false);
  const loadedNotices = useRef(false);
  const [sound, setSound] = useState(false);
  const history = view === 'Histórico';
  const unread = data.notificacoes.filter(n => !n.lida_em).length;
  const visibleNotices=onlyUnread?data.notificacoes.filter(n=>!n.lida_em):data.notificacoes;

  async function rpc(name: string, args: Record<string,unknown>) {
    const {data: result,error,status} = await db.rpc(name,args);
    if (error) {
      if(error.code==='PGRST202'&&(name==='movimentar_item'||name==='movimentar_pedido')) throw new Error('Aplique as migrações de operação no Supabase para atualizar o pedido.');
      throw Object.assign(error,{status});
    }
    return result;
  }

  async function refresh() {
    if (!navigator.onLine||!mounted.current) return;
    if (refreshing.current) {refreshQueued.current=true;return;}
    refreshing.current = true;
    try {
      const tables=(Object.keys(empty) as (keyof Snapshot)[]).filter(table=>!['pedidos','atendimentos','pedido_itens'].includes(table)
        &&(table!=='notificacoes'||waiterView)&&(waiter||!['produtos','categorias','grupos_adicionais','opcoes_adicionais'].includes(table)));
      const itemColumns='*,pedido_item_adicionais(id,nome,preco),movimentacoes_itens(novo,motivo,criado_em,usuario_id)';
      async function page<T>(request:(start:number,end:number)=>PromiseLike<{data:unknown;error:unknown}>) {
        const result:T[]=[];
        for(let start=0;;start+=250){
          const {data:rows,error}=await request(start,start+249);
          if(error) throw error;
          const batch=(rows??[]) as T[];
          result.push(...batch);
          if(batch.length<250) return result;
        }
      }
      async function byIds<T>(table:string,ids:string[]) {
        const unique=[...new Set(ids)];
        const result:T[]=[];
        for(let index=0;index<unique.length;index+=80) {
          const {data:rows,error}=await db.from(table).select('*').eq('restaurante_id',rid).in('id',unique.slice(index,index+80));
          if(error)throw error;
          result.push(...(rows as T[]));
        }
        return result;
      }
      const [pairs,active,recent,services]=await Promise.all([
        Promise.all(tables.map(async table=>{
          if(table==='usuarios'&&!manager)return [table,await rpc('equipe_operacional',{})];
          if(table==='notificacoes'){
            const {data:rows,error}=await db.from(table).select('*').eq('restaurante_id',rid).order('criado_em',{ascending:false}).limit(200);
            if(error)throw error;
            return [table,rows??[]];
          }
          return [table,await page((start,end)=>db.from(table).select('*').eq('restaurante_id',rid).order('id').range(start,end))];
        })),
        page<Item>((start,end)=>db.from('pedido_itens').select(itemColumns).eq('restaurante_id',rid)
          .in('status',['NOVO','PREPARANDO','PRONTO']).order('criado_em').order('id').range(start,end)),
        (async()=>{
          if(!manager||!periodDays.current){
            const {data,error}=await db.from('pedido_itens').select(itemColumns).eq('restaurante_id',rid)
              .in('status',['ENTREGUE','CANCELADO','RECUSADO']).order('criado_em',{ascending:false}).limit(200);
            if(error)throw error;
            return (data??[]) as unknown as Item[];
          }
          const since=new Date(Date.now()-Number(periodDays.current)*86400000).toISOString();
          return page<Item>((start,end)=>db.from('pedido_itens').select(itemColumns).eq('restaurante_id',rid)
            .in('status',['ENTREGUE','CANCELADO','RECUSADO']).gte('criado_em',since).order('id').range(start,end));
        })(),
        page<Service>((start,end)=>db.from('atendimentos').select('*').eq('restaurante_id',rid).is('encerrado_em',null).order('id').range(start,end)),
      ]);

      const settled:Item[]=[];
      if(waiter&&services.length){
        for(let index=0;index<services.length;index+=60){
          const serviceIds=services.slice(index,index+60).map(a=>a.id);
          settled.push(...await page<Item>((start,end)=>db.from('pedido_itens')
            .select(itemColumns+',pedidos!inner(atendimento_id)').eq('restaurante_id',rid)
            .in('pedidos.atendimento_id',serviceIds).in('status',['ENTREGUE','CANCELADO','RECUSADO'])
            .order('id').range(start,end)));
        }
      }
      const items=[...new Map([...active,...recent,...settled].map(item=>[item.id,item])).values()];
      const orders=await byIds<Order>('pedidos',items.map(item=>item.pedido_id));
      const activeIds=new Set(services.map(a=>a.id));
      const closed=await byIds<Service>('atendimentos',orders.map(order=>order.atendimento_id).filter(aid=>!activeIds.has(aid)));
      if(!mounted.current)return;
      const snapshot={...empty,...Object.fromEntries(pairs),pedidos:orders,pedido_itens:items,atendimentos:[...services,...closed]} as Snapshot;
      loadedNotices.current = true;
      setServerAvailable(true);
      setData(snapshot);
      setLoaded(true);
      if (waiterView) {
        const cache = {...empty, mesas: snapshot.mesas, categorias: snapshot.categorias, setores: snapshot.setores, produtos: snapshot.produtos, grupos_adicionais: snapshot.grupos_adicionais, opcoes_adicionais: snapshot.opcoes_adicionais, atendimentos: snapshot.atendimentos.filter(a => !a.encerrado_em)};
        await writeLocal(key+'/cardapio',cache).catch(()=>undefined);
      }
    } catch(error) { setServerAvailable(false); throw error; }
    finally {
      refreshing.current=false;
      if(refreshQueued.current){
        refreshQueued.current=false;
        void refresh().catch(error=>setMessage(errorText(error)));
      }
    }
  }

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try { await work(); } catch (error) { setMessage(errorText(error)); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (!waiter) { setRestored(true); return; }
    void Promise.all([readLocal<Snapshot>(key+'/cardapio'),readLocal<Pending[]>(key+'/fila')]).then(([cache,queue]) => {
      if (cache) {setData(cache);setLoaded(true);}
      setPending(queue ?? []);
    }).catch(error => setMessage(errorText(error))).finally(() => setRestored(true));
  },[key,waiter]);

  useEffect(() => {
    if (!restored) return;
    const update = () => { void refresh().catch(error => setMessage(errorText(error))); };
    const network = () => {
      setOnline(navigator.onLine);
      if (!navigator.onLine) {setConnected(false);setServerAvailable(false);}
      else update();
    };
    let debounce: ReturnType<typeof setTimeout>;
    const channel = db.channel('operacao-'+key);
    for (const table of ['atendimentos','pedido_itens','mesas','produtos','categorias','setores','grupos_adicionais','opcoes_adicionais','usuarios_setores',...(waiterView?['notificacoes']:[])]) {
      channel.on('postgres_changes',{event:'*',schema:'public',table,filter:'restaurante_id=eq.'+rid},() => {
        clearTimeout(debounce);
        debounce = setTimeout(update,200);
      });
    }
    channel.subscribe(status => { setConnected(status==='SUBSCRIBED'); if (status==='SUBSCRIBED') update(); });
    update();
    const clock = setInterval(() => setNow(Date.now()),15000);
    const poll = setInterval(update,30000);
    window.addEventListener('online',network);
    window.addEventListener('offline',network);
    return () => {
      clearInterval(clock); clearInterval(poll); clearTimeout(debounce);
      window.removeEventListener('online',network); window.removeEventListener('offline',network);
      void db.removeChannel(channel);
    };
  },[key,restored,waiterView,manager,waiter]);

  useEffect(() => {
    if (!waiter || !online || !restored || syncing.current) return;
    const next = pending.find(p => !p.erro);
    if (!next) return;
    syncing.current = true;
    void (async () => {
      let change: (queue: Pending[])=>Pending[];
      try {
        let received=false;
        if(next.conferir){
          setMessage('Conferindo se chegou…');
          const {data:pedido,error,status}=await db.from('pedidos').select('id')
            .eq('restaurante_id',rid).eq('atendimento_id',next.p_atendimento).eq('id',next.p_id).maybeSingle();
          if(error)throw Object.assign(error,{status,consulta:true});
          received=!!pedido;
        }
        if(!received){
          await updateLocal<Pending[]>(key+'/fila',queue=>(queue??[]).map(p=>p.p_id===next.p_id?{...p,conferir:true}:p));
          await rpc('enviar_pedido',{p_id:next.p_id,p_atendimento:next.p_atendimento,p_itens:next.p_itens});
        }
        change = queue => queue.filter(p => p.p_id !== next.p_id);
      } catch (error) {
        const msg = errorText(error);
        const status=error&&typeof error==='object'&&'status' in error?error.status:undefined;
        if (!navigator.onLine || [0,408,429].includes(Number(status)) || Number(status)>=500 ||
          /fetch|network|timeout/i.test(msg) || (error&&typeof error==='object'&&'consulta' in error)) {
          setMessage('Conferindo se chegou… O FoodLive vai consultar este pedido antes de tentar enviar novamente.');
          await new Promise(resolve => setTimeout(resolve,status===429?60000:5000));
          change = queue => [...queue];
        } else {
          change = queue => queue.map(p => p.p_id === next.p_id ? {...p,conferir:false,erro:msg} : p);
        }
      }
      const updated = await updateLocal<Pending[]>(key+'/fila',queue=>change(queue??[]));
      syncing.current = false;
      setPending(updated);
      if (updated.length < pending.length) {
        setMessage('Pedido recebido pelo servidor.');
        await refresh();
      }
    })().catch(error => { syncing.current = false; setMessage(errorText(error)); });
  },[pending,online,restored,key,waiter,rid]);

  useEffect(() => {
    if(production&&!loaded)return;
    if(!production&&!loadedNotices.current)return;
    const newest = data.notificacoes[0]?.id ?? null;
    const newItems=new Set(data.pedido_itens.filter(item=>item.status==='NOVO').map(item=>item.id));
    const newTicket=production&&!!previousProduction.current&&[...newItems].some(item=>!previousProduction.current?.has(item));
    if(production)previousProduction.current=newItems;
    if (newTicket||(!production&&newest&&lastNotice.current!==undefined&&lastNotice.current!==newest)) {
      if(!production)navigator.vibrate?.(160);
      const context = audio.current;
      if (context?.state === 'running') {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.frequency.value = 660;
        gain.gain.value = 0.13;
        oscillator.connect(gain).connect(context.destination);
        oscillator.start();
        oscillator.stop(context.currentTime+0.22);
      }
    }
    lastNotice.current = newest;
  },[data.notificacoes,data.pedido_itens,loaded,production]);

  useEffect(() => {
    if (!waiter || !online) return;
    let current = true;
    const products = data.produtos.filter(p => p.foto);
    void Promise.all(products.map(async p => {
      const {data: image} = await db.storage.from('cardapio').createSignedUrl(p.foto,3600);
      return [p.id,image?.signedUrl ?? ''] as const;
    })).then(urls => { if (current) setPhotos(Object.fromEntries(urls)); });
    return () => { current = false; };
  },[db,data.produtos,online,waiter]);

  async function reviewOrder(order:Pending) {
    if(cart.length || syncing.current) throw new Error('Conclua o carrinho atual antes de revisar outro pedido.');
    const next = order.p_itens.flatMap(line=>{
      const current = data.produtos.find(p=>p.id===line.produto_id&&p.disponivel&&data.categorias.some(c=>c.id===p.categoria_id&&c.ativo)&&data.setores.some(s=>s.id===p.setor_id&&s.ativo));
      if(!current) return [];
      return [{...line,id:orderId(),preco:current.preco,adicionais:line.adicionais.flatMap(add=>{
        const option=data.opcoes_adicionais.find(o=>o.id===add.id&&o.disponivel&&data.grupos_adicionais.some(g=>g.id===o.grupo_id&&g.produto_id===current.id&&g.ativo));
        return option?[{id:option.id,preco:option.preco}]:[];
      })}];
    });
    if(!next.length) throw new Error('Nenhum dos produtos deste pedido continua disponível.');
    setCart(next);
    setService(data.atendimentos.some(a=>a.id===order.p_atendimento&&!a.encerrado_em)?order.p_atendimento:'');
    setReviewing(order.p_id);
    setMessage('Confira os produtos, preços e adicionais atualizados. Selecione uma mesa ativa para enviar novamente.');
  }

  async function queueOrder() {
    if (!canAdd || !cart.length || !restored || syncing.current || savingDraft.current) return;
    savingDraft.current=true;
    try {
      const order = {p_id:orderId(),p_atendimento:service,p_itens:cart};
      const updated = await updateLocal<Pending[]>(key+'/fila',queue=>[...(queue??[]).filter(p=>p.p_id!==reviewing),order]);
      setPending(updated);
      setCart([]);
      setSheet(undefined);
      setReviewing('');
      setMessage('Pedido guardado neste aparelho. A confirmação do servidor aparecerá após a sincronização.');
    } finally {
      savingDraft.current=false;
    }
  }

  const tableService = (mesa: string) => data.atendimentos.find(a => a.mesa_id === mesa && !a.encerrado_em);
  const tableName = (atendimento?: string) => data.mesas.find(m => m.id === data.atendimentos.find(a => a.id === atendimento)?.mesa_id)?.nome ?? 'Mesa';
  const activeService=data.atendimentos.find(row=>row.id===service);
  const canAdd=!!activeService&&!activeService.encerrado_em&&!activeService.pagamento_solicitado_em&&(!waiterView||activeService.garcom_responsavel_id===id);
  const kitchenDisplay=production||kitchenMode;
  const ordersById=new Map(data.pedidos.map(order=>[order.id,order]));
  const servicesById=new Map(data.atendimentos.map(row=>[row.id,row]));
  const staffById=new Map(data.usuarios.map(user=>[user.id,user.nome]));
  const items = data.pedido_itens.filter(i => {
    const order=ordersById.get(i.pedido_id);
    if(perfil==='GARCOM'&&!order)return false;
    if(perfil==='GARCOM'&&view==='Meus pedidos'&&order&&(servicesById.get(order.atendimento_id)?.garcom_responsavel_id??order.garcom_id)!==id)return false;
    if(view==='Meus pedidos')return !terminal(i.status);
    if (history) return terminal(i.status)&&(!historyMesa||data.atendimentos.some(a=>a.mesa_id===historyMesa&&a.id===data.pedidos.find(p=>p.id===i.pedido_id)?.atendimento_id));
    if (view === 'Mesas') return order?.atendimento_id === service;
    if (view === 'Balcão' || cashier) return counter?!terminal(i.status):i.status==='PRONTO';
    if(mesaFilter&&!data.atendimentos.some(a=>a.id===order?.atendimento_id&&a.mesa_id===mesaFilter))return false;
    if(employeeFilter&&order?.garcom_id!==employeeFilter)return false;
    if(period&&Date.parse(i.criado_em)<now-Number(period)*86400000)return false;
    const searchable=[i.pedido_id,i.nome,tableName(order?.atendimento_id),staffById.get(order?.garcom_id??'')].join(' ').toLocaleLowerCase('pt-BR');
    return (statusFilter?i.status===statusFilter:!terminal(i.status)) && (!sector || i.setor_id===sector)
      && searchable.includes(orderSearch.trim().toLocaleLowerCase('pt-BR'));
  });
  if(view==='Meus pedidos')items.sort((a,b)=>Number(b.status==='PRONTO')-Number(a.status==='PRONTO'));
  const tabTotal=(atendimento:string)=>data.pedido_itens
    .filter(item=>ordersById.get(item.pedido_id)?.atendimento_id===atendimento&&!['CANCELADO','RECUSADO'].includes(item.status))
    .reduce((sum,item)=>sum+amount(item),0);
  const removeFromTab=(item:Item)=>void run(async()=>{
    const motivo=window.prompt('Motivo para remover '+item.nome+' da conta:')?.trim();
    if(!motivo)return;
    await rpc('operar_item_comanda',{p_item:item.id,p_acao:'CANCELAR',p_texto:motivo});
    setData(previous=>({...previous,pedido_itens:previous.pedido_itens.map(line=>line.id===item.id?{...line,status:'CANCELADO'}:line)}));
    setMessage('Item removido da conta.');
    await refresh();
  });
  const action = (item: string, actionName: string, reason?: string) => void run(async () => {
    if(actionName==='CANCELADO')await rpc('operar_item_comanda',{p_item:item,p_acao:'CANCELAR',p_texto:reason});
    else await rpc('movimentar_item',{p_item:item,p_acao:actionName,p_motivo:reason ?? null});
    if(statusLabel[actionName]){
      setData(previous=>({...previous,pedido_itens:previous.pedido_itens.map(line=>line.id===item?{...line,status:actionName}:line)}));
      setMessage(actionName==='PREPARANDO'?'Preparo iniciado.':actionName==='PRONTO'?'Item pronto para entregar.':actionName==='ENTREGUE'?'Entrega confirmada.':'Status atualizado.');
    }
    await refresh();
  });
  const primaryViews=production||kitchenMode||cashier?[]:manager?(initialView==='Fila'?['Fila','Balcão','Histórico']:[]):['Mesas','Meus pedidos'];
  const orderAction = (orderId: string, status: 'PREPARANDO'|'PRONTO'|'ENTREGUE') => void run(async () => {
    await rpc('movimentar_pedido',{p_pedido:orderId,p_acao:status});
    setData(previous=>({...previous,pedido_itens:previous.pedido_itens.map(line=>{
      if(line.pedido_id!==orderId||terminal(line.status)||(status==='PREPARANDO'&&line.status!=='NOVO'))return line;
      return {...line,status};
    })}));
    setMessage(status==='PREPARANDO'?'Pedido em preparo.':status==='PRONTO'?'Pedido pronto.':'Entrega confirmada.');
    await refresh();
  });
  const cartCount = cart.reduce((total,line)=>total+line.quantidade,0);
  const cartTotal = cart.reduce((total,line)=>total+lineAmount(line),0);
  function openCallAttendance(attendance:string){
    if(!cartCount&&!product){setView('Mesas');setService(attendance);setSheet(undefined);}
    setMessage('Comanda aberta. A mesa está sob seu atendimento.');
    void refresh().catch(error=>setMessage(errorText(error)));
  }
  const composing=waiter&&view==='Mesas'&&!!service;
  const draftCounts=new Map<string,number>();
  const latestDraft=new Map<string,Line>();
  for(const line of cart){
    draftCounts.set(line.produto_id,(draftCounts.get(line.produto_id)??0)+line.quantidade);
    latestDraft.set(line.produto_id,line);
  }
  const openTables = data.mesas.filter(m=>tableService(m.id)).sort((a,b)=>
    Number(tableService(b.id)?.garcom_responsavel_id===id)-Number(tableService(a.id)?.garcom_responsavel_id===id));
  const freeTables = data.mesas.filter(m=>m.ativo&&!tableService(m.id));
  const categoriesById=new Map(data.categorias.map(row=>[row.id,row]));
  const sectorsById=new Map(data.setores.map(row=>[row.id,row]));
  const normalizeSearch=(value:string)=>value.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('pt-BR');
  const activeCategories=data.categorias.filter(group=>group.ativo);
  const activeCategoryNames=new Set(activeCategories.map(group=>normalizeSearch(group.nome)));
  const customizedProducts=new Set(data.grupos_adicionais.filter(group=>group.ativo).map(group=>group.produto_id));
  const productSearch=normalizeSearch(filter.trim());
  const usage=new Map<string,number>();
  if(waiterView)for(const item of data.pedido_itens){
    if(!['CANCELADO','RECUSADO'].includes(item.status))usage.set(item.nome,(usage.get(item.nome)??0)+item.quantidade);
  }
  const visibleProducts=data.produtos.filter(p=>{
    const group=categoriesById.get(p.categoria_id);
    const department=sectorsById.get(p.setor_id);
    return p.disponivel&&group?.ativo&&department?.ativo
      &&(!category||p.categoria_id===category||category==='@'+catalogKind(group,department))
      &&normalizeSearch(p.nome).includes(productSearch);
  }).sort((a,b)=>(usage.get(b.nome)??0)-(usage.get(a.nome)??0)||a.nome.localeCompare(b.nome,'pt-BR'));
  function chooseProduct(item:Product,line?:Line){setMessage('');setEditingLine(line);setProduct(item);}
  function closeEditor(){setEditingLine(undefined);setProduct(undefined);}
  function addSimpleProduct(item:Product){
    setMessage('');
    if(data.grupos_adicionais.some(group=>group.ativo&&group.obrigatorio&&group.minimo>0&&group.produto_id===item.id)){
      chooseProduct(item);return;
    }
    const draft:Line={id:orderId(),produto_id:item.id,preco:item.preco,quantidade:1,observacoes:'',adicionais:[]};
    setCart(previous=>{
      const match=previous.find(line=>line.produto_id===item.id&&Number(line.preco)===Number(item.preco)&&line.quantidade<99&&!line.observacoes&&!line.adicionais.length);
      return match?previous.map(line=>line.id===match.id?{...line,quantidade:line.quantidade+1}:line):[...previous,draft];
    });
  }
  function changeQuantity(lineId:string,change:number){
    setCart(previous=>previous.map(line=>line.id===lineId?{...line,quantidade:Math.max(1,Math.min(99,line.quantidade+change))}:line));
  }
  function removeProduct(productId:string){
    setMessage('');
    setCart(previous=>{
      const line=[...previous].reverse().find(item=>item.produto_id===productId);
      if(!line)return previous;
      return line.quantidade===1?previous.filter(item=>item.id!==line.id):previous.map(item=>item.id===line.id?{...item,quantidade:item.quantidade-1}:item);
    });
  }
  function renderCart(){
    return <div className="waiter-sheet-cart order-review">
      {message&&<p role="status" className="notice">{message}</p>}
      {cart.length>0?<h4>Novos itens</h4>:<p>Adicione produtos do cardápio para montar o pedido.</p>}
      {cart.map(line=>{
        const item=data.produtos.find(p=>p.id===line.produto_id);
        const name=item?.nome??'Produto indisponível';
        const extras=line.adicionais.map(extra=>data.opcoes_adicionais.find(o=>o.id===extra.id)?.nome).filter(Boolean);
        return <article key={line.id} className="cart-line"><div className="cart-line-title"><strong>{name}</strong><strong>{money.format(lineAmount(line))}</strong></div>
          {extras.length>0&&<small>{extras.join(', ')}</small>}{line.observacoes&&<small>Obs. {line.observacoes}</small>}
          <div className="quantity-actions"><button type="button" className="ghost" aria-label={`Diminuir quantidade de ${name}`} disabled={busy||line.quantidade<=1||editingLine?.id===line.id} onClick={()=>changeQuantity(line.id,-1)}>−</button>
            <span>{line.quantidade}</span><button type="button" className="ghost" aria-label={`Aumentar quantidade de ${name}`} disabled={busy||line.quantidade>=99||editingLine?.id===line.id} onClick={()=>changeQuantity(line.id,1)}>+</button>
            {item&&<button type="button" className="text-button" disabled={busy||!!product} aria-label={`Editar ${name}`} onClick={()=>chooseProduct(item,line)}>Editar</button>}
            <button type="button" className="text-button" disabled={busy} aria-label={`Remover ${name}`} onClick={()=>{if(editingLine?.id===line.id)closeEditor();setCart(previous=>previous.filter(x=>x.id!==line.id));}}>Remover</button>
          </div></article>;
      })}
      <div className="cart-line-title cart-total" aria-live="polite"><span>{cartCount} {cartCount===1?'item':'itens'}</span><strong>{money.format(cartTotal)}</strong></div>
      <button type="button" className="cart-send" disabled={!canAdd||!cartCount||busy||!restored||syncing.current} onClick={()=>void run(queueOrder)}>{busy?'Salvando…':online?'Confirmar e enviar':'Guardar pedido offline'}</button>
    </div>;
  }
  function renderTable(m:Snapshot['mesas'][number]){
    const active=tableService(m.id);
    const own=active?.garcom_responsavel_id===id;
    const other=waiterView&&!!active&&!own;
    const status=!active?'Livre':active.pagamento_solicitado_em?'Aguardando pagamento':!waiterView?'Aberta':own?'Sua mesa':active.garcom_responsavel_id?'Outro atendente':'Sem responsável';
    return <button type="button" key={m.id} className="ghost" data-table-status={active?.pagamento_solicitado_em?'payment':other?'other':active?'owned':'free'} disabled={busy||other||(!online&&!active)} onClick={()=>void run(async()=>{
      setService(active?.id??await rpc('abrir_atendimento',{p_mesa:m.id}));
      await refresh();
    })}><Icon name="tables"/><strong>{m.nome}</strong><small>{status}</small>
      {active&&(manager||own)&&online&&<span>{money.format(tabTotal(active.id))}</span>}
    </button>;
  }
  function renderTicket(item:Item){
        const order=ordersById.get(item.pedido_id);
        const minutes=Math.max(0,Math.floor((now-Date.parse(item.criado_em))/60000));
        const late=minutes>=delay&&['NOVO','PREPARANDO'].includes(item.status);
        const orderItems=data.pedido_itens.filter(line=>line.pedido_id===item.pedido_id);
        const pendingItems=orderItems.filter(line=>!terminal(line.status));
        const orderTotal=orderItems.filter(line=>!['CANCELADO','RECUSADO'].includes(line.status)).reduce((sum,line)=>sum+amount(line),0);
        const firstForOrder=items.find(line=>line.pedido_id===item.pedido_id&&!terminal(line.status))?.id===item.id;
        const responsible=!!order&&(servicesById.get(order.atendimento_id)?.garcom_responsavel_id??order.garcom_id)===id;
        const canDeliver=responsible&&waiter||cashier||perfil==='PROPRIETARIO';
        const canManageItem=manager&&['NOVO','PREPARANDO'].includes(item.status);
        const canRemove=manager&&view==='Mesas'&&item.direto_na_conta&&item.status==='ENTREGUE';
        const startOrder=firstForOrder&&manager&&pendingItems.filter(line=>line.status==='NOVO').length>1;
        const readyOrder=firstForOrder&&manager&&pendingItems.filter(line=>['NOVO','PREPARANDO'].includes(line.status)).length>1;
        const deliverOrder=firstForOrder&&waiter&&responsible&&pendingItems.length>1&&pendingItems.every(line=>line.status==='PRONTO');
        return <article key={item.id} className={'item-ticket order-ticket'+(late?' late':'')} data-ticket-status={item.status}>
          <small>{onOpenTable&&order?.atendimento_id?<button className='text-button ticket-table-link' onClick={()=>{const mesa=data.atendimentos.find(a=>a.id===order.atendimento_id)?.mesa_id;if(mesa)onOpenTable(mesa);}}>{tableName(order.atendimento_id)}</button>:tableName(order?.atendimento_id)}{!waiterView&&` · Pedido ${item.pedido_id.slice(0,8)} · ${sectorsById.get(item.setor_id)?.nome??'Setor'}`}{production&&' · '+noticeDate.format(new Date(item.criado_em))}</small>
          <strong>{item.quantidade} × {item.nome}</strong>{!waiterView&&staffById.has(order?.garcom_id??'')&&<span>{staffById.get(order?.garcom_id??'')}</span>}
          {order?.origem==='QR'&&<small>QR da mesa</small>}
          {!!item.pedido_item_adicionais?.length&&<span>{item.pedido_item_adicionais.map(a=>a.nome).join(', ')}</span>}
          {item.observacoes&&<p>{item.observacoes}</p>}{history&&<details><summary>Movimentações</summary>{[...(item.movimentacoes_itens??[])].sort((a,b)=>Date.parse(a.criado_em)-Date.parse(b.criado_em)).map((event,index)=><p key={event.criado_em+'-'+index}>{event.novo} · {new Date(event.criado_em).toLocaleString('pt-BR')} · {staffById.get(event.usuario_id)??event.usuario_id?.slice(0,8)??'Sistema'}{event.motivo&&' · '+event.motivo}</p>)}</details>}
          <div className="ticket-meta"><span className="order-tag" data-order-status={item.status}>{item.direto_na_conta&&item.status==='ENTREGUE'?'Na conta':statusLabel[item.status]??item.status}</span>
            {!terminal(item.status)&&<span className={late?'order-late':''}><Icon name="clock" size={14}/>{minutes} min{late?' · Atrasado':''}</span>}
            {!production&&!waiterView&&<strong>{money.format(amount(item))}</strong>}
          </div>
          {!production&&!waiterView&&firstForOrder&&orderItems.length>1&&<small>Total do pedido: {money.format(orderTotal)}</small>}
          {!history&&online&&<div className="ticket-actions">
            {(manager||production)&&item.status==='NOVO'&&<button className="with-icon" disabled={busy} onClick={()=>action(item.id,'PREPARANDO')}><Icon name="clock"/>Iniciar preparo</button>}
            {((manager||production)&&item.status==='PREPARANDO'||counter&&['NOVO','PREPARANDO'].includes(item.status))&&<button className="with-icon" disabled={busy} onClick={()=>action(item.id,'PRONTO')}><Icon name="counter"/>Marcar pronto</button>}
            {canDeliver&&item.status==='PRONTO'&&<button className="with-icon" disabled={busy} onClick={()=>action(item.id,'ENTREGUE')}><Icon name="check"/>Confirmar entrega</button>}
            {deliverOrder&&<button className="ghost" disabled={busy} onClick={()=>orderAction(item.pedido_id,'ENTREGUE')}>Entregar o pedido inteiro</button>}
            {(canManageItem||canRemove||startOrder||readyOrder)&&<details className="ticket-options">
              <summary>Mais ações</summary>
              <div className="operation-actions">
                {startOrder&&<button className="ghost" disabled={busy} onClick={()=>orderAction(item.pedido_id,'PREPARANDO')}>Iniciar todo o pedido</button>}
                {readyOrder&&<button className="ghost" disabled={busy} onClick={()=>orderAction(item.pedido_id,'PRONTO')}>Marcar todo o pedido como pronto</button>}
                {canRemove&&<button className="ghost" disabled={busy} onClick={()=>removeFromTab(item)}>Remover da conta</button>}
                {canManageItem&&<><button className="ghost" disabled={busy} onClick={()=>{const motivo=window.prompt('Motivo do cancelamento:')?.trim();if(motivo)action(item.id,'CANCELADO',motivo);}}>Cancelar item</button>
                  <form onSubmit={e=>{e.preventDefault();action(item.id,'RECUSADO',String(new FormData(e.currentTarget).get('motivo')));}}><input name="motivo" aria-label="Motivo da recusa" placeholder="Motivo da recusa" maxLength={500} required/><button className="ghost" disabled={busy}>Recusar</button></form></>}
              </div>
            </details>}
          </div>}
        </article>;
  }
  return <section ref={screen} className={'operation'+(composing?' order-composing':'')+(kitchenDisplay?' production-screen':'')+(initialView==='Mesas'?' tables-screen':initialView==='Fila'?' orders-screen':'')}>
    {!composing&&<div className="operation-heading"><h2>{perfil==='COZINHA'?'Produção · Cozinha':perfil==='BAR'?'Produção · Bar':kitchenMode?'Painel de produção':view==='Meus pedidos'?'Minhas comandas':counter&&view==='Fila'?'Retirada de pedidos':view==='Balcão'||perfil==='CAIXA'&&view==='Fila'?'Pedidos prontos':initialView==='Fila'?'Pedidos':view}</h2><span className="connection-badge" data-online={connected&&online} role="status"><TextState text={!online ? 'Sem internet' : !serverAvailable ? 'Aguardando servidor' : connected ? 'Tempo real conectado' : 'Reconectando tempo real'}/></span>
      {waiterView&&<button type="button" className="icon-button waiter-bell" aria-haspopup="dialog" aria-label={unread?`Notificações, ${unread} não lidas`:'Notificações'} onClick={()=>{setMessage('');setSheet('notices');}}><Icon name="bell" size={21}/>{unread>0&&<span aria-hidden="true">{unread>99?'99+':unread}</span>}</button>}
      {(production||kitchenMode)&&document.fullscreenEnabled&&<button className='ghost' onClick={()=>void run(async()=>{if(fullscreen)await document.exitFullscreen();else await screen.current?.requestFullscreen();})}><Icon name='expand'/>{fullscreen?'Sair da tela cheia':'Tela cheia'}</button>}</div>}
    {production&&<button type="button" className="ghost" disabled={sound} onClick={()=>void run(async()=>{audio.current??=new AudioContext();await audio.current.resume();setSound(true);})}>{sound?'Som ativado':'Ativar alerta sonoro'}</button>}
    {!composing&&primaryViews.length>0&&<SlidingTabs className={'task-nav'+(perfil==='GARCOM'?' waiter-nav':'')} label="Operação">
      {primaryViews.map(tab=><button key={tab} aria-pressed={view===tab} className={view===tab?'':'ghost'} onClick={()=>setView(tab)}>
        {waiterView&&<Icon name={tab==='Mesas'?'tables':'orders'}/>} {tab==='Balcão'&&<Icon name="counter"/>} {tab==='Meus pedidos'?'Minhas comandas':tab}
      </button>)}
      {waiterView&&onProfile&&<button type="button" className="ghost" onClick={onProfile}><Icon name="people"/>Perfil</button>}
    </SlidingTabs>}
    {message&&!composing&&!sheet&&!product&&<p role="status" className="notice">{message}</p>}
    {!loaded&&online&&!message?<Skeleton label='Carregando operação…'/>:(!loaded||(!online||!serverAvailable)&&!waiter)?<div className="operation-actions"><p>Aguardando conexão com o servidor.</p><button type="button" className="ghost" disabled={busy||!online} onClick={()=>void run(refresh)}>Tentar novamente</button></div>:<>
      {view==='Indicadores' && <div className="table-map">
        {[
          ['Mesas livres',data.mesas.filter(m=>m.ativo&&!tableService(m.id)).length],
          ['Mesas ocupadas',data.atendimentos.filter(a=>!a.encerrado_em).length],
          ['Pedidos ativos',new Set(data.pedido_itens.filter(i=>!terminal(i.status)).map(i=>i.pedido_id)).size],
          ['Itens em preparo',data.pedido_itens.filter(i=>i.status==='PREPARANDO').length],
          ['Itens prontos',data.pedido_itens.filter(i=>i.status==='PRONTO').length],
          ['Itens atrasados',data.pedido_itens.filter(i=>['NOVO','PREPARANDO'].includes(i.status)&&now-Date.parse(i.criado_em)>=delay*60000).length],
          ['Funcionários ativos',data.usuarios.filter(u=>u.ativo&&u.perfil&&u.perfil!=='PROPRIETARIO').length],
        ].map(([label,value])=><article key={label}><strong>{value}</strong> {label}</article>)}
      </div>}
      {waiterView&&sheet==='notices'&&<BottomSheet title="Notificações" onClose={()=>setSheet(undefined)}><div className="notification-center">
        <QrOrders db={db} onOpen={openCallAttendance}/>
        {message&&<p className="notice" role="status">{message}</p>}
        <div className="notification-toolbar"><p role="status">{unread===0?'Tudo lido':`${unread} ${unread===1?'aviso não lido':'avisos não lidos'}`}</p>
          <div className="operation-actions" role="group" aria-label="Filtrar notificações"><button type="button" className="ghost" aria-pressed={!onlyUnread} onClick={()=>setOnlyUnread(false)}>Todas</button><button type="button" className="ghost" aria-pressed={onlyUnread} onClick={()=>setOnlyUnread(true)}>Não lidas</button></div>
          <details><summary>Avisos neste aparelho</summary><div className="operation-actions"><button type="button" className="ghost" disabled={sound} onClick={()=>void run(async()=>{audio.current??=new AudioContext();await audio.current.resume();setSound(true);})}>{sound?'Som ativado':'Ativar som'}</button><><button type="button" disabled={busy||!online} onClick={()=>void run(async()=>{await configurePush(db,true);setMessage('Notificações deste aparelho ativadas.');})}>Ativar notificações push</button><button type="button" className="ghost" disabled={busy||!online} onClick={()=>void run(async()=>{await configurePush(db,false);setMessage('Notificações deste aparelho desativadas.');})}>Desativar push</button></></div></details>
        </div>
        {!visibleNotices.length?<p className="admin-empty">{onlyUnread?'Nenhuma notificação por ler.':'Os avisos da operação aparecerão aqui.'}</p>:<ul className="notification-list">
          {visibleNotices.map(n=>{
            const item=data.pedido_itens.find(i=>i.id===n.item_id);
            return <li key={n.id} data-unread={!n.lida_em}>
              <div><strong>{noticeLabel[n.tipo]??n.tipo}{item&&` · ${item.nome}`}{n.mesa_id&&` · ${data.mesas.find(m=>m.id===n.mesa_id)?.nome??'Mesa'}`}</strong><div className="notification-meta"><span>{n.lida_em?'Lida':'Não lida'}</span>{n.criado_em&&<time dateTime={n.criado_em}>{noticeDate.format(new Date(n.criado_em))}</time>}</div></div>
              {!n.lida_em&&<button type="button" className="ghost" disabled={busy||!online} onClick={()=>void run(async()=>{await rpc('ler_notificacao',{p_id:n.id});await refresh();})}>Marcar como lida</button>}
            </li>;
          })}
        </ul>}
      </div></BottomSheet>}
      {waiter && view==='Mesas' && <>
        {sheet!=='notices'&&<QrOrders db={db} mesa={activeService?.mesa_id} atendimento={activeService?.id} onOpen={waiterView?openCallAttendance:undefined}/>}
        {!service&&selectedTable&&onBackToTables&&<button type="button" className="ghost" onClick={onBackToTables}>Voltar às comandas</button>}
        {!service&&!selectedTable&&(waiterView?<div className="waiter-tables">
          <div className="waiter-table-group"><h3>Mesas abertas <span>{openTables.length}</span></h3>
            {openTables.length?<div className="table-map">{openTables.map(renderTable)}</div>:<p>Nenhuma mesa aberta.</p>}
          </div>
          <div className="waiter-table-group"><h3>Mesas livres <span>{freeTables.length}</span></h3>
            {freeTables.length?<div className="table-map">{freeTables.map(renderTable)}</div>:<p>Nenhuma mesa livre.</p>}
          </div>
        </div>:<><div className="tables-summary"><span><strong>{freeTables.length}</strong> livres</span><span><strong>{openTables.length}</strong> abertas</span></div><div className="table-map">{data.mesas.filter(m=>m.ativo||tableService(m.id)).map(renderTable)}</div></>)}
        {reviewing&&<button className='ghost' onClick={()=>{setCart([]);setReviewing('');}}>Cancelar revisão</button>}
        {service&&<div className="order-entry">
          <header className="order-entry-header" ref={focusForm} tabIndex={-1}>
            <button type="button" className="ghost icon-button order-back" aria-label="Voltar às mesas" disabled={busy||cartCount>0} onClick={()=>{
              if(onBackToTables){onBackToTables();return;}
              setService('');closeEditor();setSheet(undefined);setFilter('');setCategory('');
            }}><Icon name="chevron"/></button>
            <div className="order-entry-title">
              <h1>{tableName(service)}</h1>
              <div className="order-entry-meta">
                <small>Comanda #{service.slice(0,8).toUpperCase()}</small>
                <span className="order-entry-status" data-open={canAdd}>{activeService?.encerrado_em?'Encerrada':activeService?.pagamento_solicitado_em?'Pagamento solicitado':!online?'Offline':!activeService?'Carregando':'Em atendimento'}</span>
              </div>
            </div>
            {orderTools}
            {waiterView&&<button type="button" className="icon-button waiter-bell" aria-haspopup="dialog" aria-label={unread?`Notificações, ${unread} não lidas`:'Notificações'} onClick={()=>{setMessage('');setSheet('notices');}}><Icon name="bell"/>{unread>0&&<span aria-hidden="true">{unread>99?'99+':unread}</span>}</button>}
          </header>
          {message&&!sheet&&!product&&<p role="status" className="order-entry-message">{message}</p>}
          {!canAdd&&activeService&&<p className="notice">{activeService.pagamento_solicitado_em?'O caixa pode reabrir a comanda para novos pedidos.':'Esta comanda está indisponível para novos pedidos.'}</p>}
          {canAdd&&<>
            <div className="order-entry-tools">
              <label className="order-entry-search"><Icon name="search" size={19}/><input type="search" aria-label="Buscar produto" placeholder="Buscar produto" value={filter} onChange={e=>setFilter(e.target.value)}/></label>
              <div className="order-entry-layout" role="group" aria-label="Visualização do cardápio">
                {(['cards','list'] as const).map(value=><button type="button" className="ghost icon-button" key={value} title={value==='cards'?'Cartões':'Lista compacta'} aria-label={value==='cards'?'Cartões':'Lista compacta'} aria-pressed={catalogLayout===value} onClick={()=>{
                  setCatalogLayout(value);
                  try{localStorage.setItem('foodlive-order-layout',value);}catch{/* A visualização ainda funciona nesta sessão. */}
                }}><Icon name={value==='cards'?'tables':'list'}/></button>)}
              </div>
            </div>
            <div className="order-entry-categories" role="group" aria-label="Categorias do cardápio">
              {[{id:'',nome:'Todos'},...activeCategories,...menuKinds.filter(kind=>kind.id!=='TODOS'&&!activeCategoryNames.has(normalizeSearch(kind.label))).map(kind=>({id:'@'+kind.id,nome:kind.label}))].map(group=><button type="button" key={group.id} className="ghost" aria-pressed={category===group.id} onClick={()=>setCategory(group.id)}>{group.nome}</button>)}
            </div>
            <div className="order-catalog-heading"><h2>Cardápio</h2><span>{visibleProducts.length} {visibleProducts.length===1?'produto':'produtos'}</span></div>
            {visibleProducts.length===0&&<p className="order-catalog-empty">Nenhum produto disponível para esta busca.</p>}
            <div className="order-catalog" data-layout={catalogLayout}>
              {visibleProducts.map(item=>{
                const count=draftCounts.get(item.id)??0;
                const actionLabel=customizedProducts.has(item.id)?'Personalizar':'Observações';
                return <article className="order-product" key={item.id} data-selected={count>0}>
                  <div className="order-product-photo" aria-hidden="true">
                    {online&&photos[item.id]?<img src={photos[item.id]} alt="" loading="lazy" decoding="async"/>:<Icon name="menu" size={26}/>}
                  </div>
                  <div className="order-product-name">
                    <h3><button type="button" className="text-button order-product-note" title={actionLabel} aria-label={`${item.nome} · ${actionLabel}`} disabled={busy} onClick={()=>chooseProduct(item,latestDraft.get(item.id))}>{item.nome}</button></h3>
                    <strong>{money.format(item.preco)}</strong>
                  </div>
                  <div className="order-product-quantity">
                    <button type="button" className="ghost" aria-label={`Diminuir ${item.nome}`} disabled={busy||count===0} onClick={()=>removeProduct(item.id)}>−</button>
                    <output aria-label={`Quantidade de ${item.nome}`}>{count}</output>
                    <button type="button" aria-label={`Adicionar ${item.nome}`} disabled={busy} onClick={()=>addSimpleProduct(item)}>+</button>
                  </div>
                </article>;
              })}
            </div>
            <div className="order-entry-footer" hidden={!cartCount}>
              <div className="order-entry-footer-inner">
                <div className="order-entry-subtotal" aria-live="polite"><div><span>{cartCount} {cartCount===1?'item selecionado':'itens selecionados'}</span><strong>{money.format(cartTotal)}</strong></div><Icon name="cart" size={24}/></div>
                <button type="button" aria-haspopup="dialog" disabled={!cartCount||busy} onClick={()=>{setMessage('');setSheet('cart');}}>Revisar pedido <Icon name="chevron"/></button>
              </div>
            </div>
            {waiterView&&<button type="button" className="ghost order-request-close" disabled={busy||!online||cartCount>0||pending.some(p=>p.p_atendimento===service)} onClick={()=>void run(async()=>{
              await rpc('operar_comanda',{p_comanda:service,p_acao:'SOLICITAR'});
              setMessage('Fechamento solicitado ao caixa.');await refresh();
            })}>Solicitar fechamento</button>}
          </>}
          {items.length>0&&<details className="order-sent">
            <summary>Itens já enviados <span>{items.reduce((sum,item)=>sum+item.quantidade,0)}</span></summary>
            <div className="item-grid">{items.map(renderTicket)}</div>
          </details>}
          {canAdd&&(product||sheet==='cart')&&<BottomSheet title={product?product.nome:`Revisar pedido · ${tableName(service)}`} onClose={()=>{if(busy)return;closeEditor();setSheet(undefined);}}>
            {product?<form ref={focusForm} key={editingLine?.id??product.id} className="operation-editor" onSubmit={e=>{
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const groups = data.grupos_adicionais.filter(g=>g.produto_id===product.id&&g.ativo);
          const selected = data.opcoes_adicionais.filter(o=>o.disponivel&&f.getAll('opcao').includes(o.id)&&groups.some(g=>g.id===o.grupo_id));
          for (const group of groups) {
            const count = selected.filter(o=>o.grupo_id===group.id).length;
            if (count>group.maximo || ((count>0||group.obrigatorio)&&count<group.minimo)) {
              setMessage('Confira as escolhas de '+group.nome+'.'); return;
            }
          }
          const line:Line={id:editingLine?.id??orderId(),produto_id:product.id,preco:product.preco,quantidade:Number(f.get('quantidade')),observacoes:String(f.get('observacoes')).trim(),adicionais:selected.map(o=>({id:o.id,preco:o.preco}))};
          setCart(previous=>editingLine?previous.map(item=>item.id===line.id?line:item):[...previous,line]);
          closeEditor();
          setMessage('');
        }}>
          {message&&<p role="status" className="notice">{message}</p>}{product.descricao&&<p>{product.descricao}</p>}
          {data.grupos_adicionais.filter(g=>g.produto_id===product.id&&g.ativo).map(g=><fieldset key={g.id}><legend>{g.nome} · {g.obrigatorio?'Obrigatório':'Opcional'} · {g.minimo} a {g.maximo}</legend>
            {data.opcoes_adicionais.filter(o=>o.grupo_id===g.id&&o.disponivel).map(o=><label key={o.id}><input type="checkbox" name="opcao" value={o.id} defaultChecked={editingLine?.adicionais.some(a=>a.id===o.id)}/>{o.nome} · {money.format(o.preco)}</label>)}</fieldset>)}
          <label>Quantidade<input name="quantidade" type="number" min="1" max="99" defaultValue={editingLine?.quantidade??1} required/></label>
          <label>Observações<textarea name="observacoes" rows={2} maxLength={500} defaultValue={editingLine?.observacoes}/></label>
          <div className="operation-actions"><button>{editingLine?'Salvar item':'Adicionar ao pedido'}</button><button className="ghost" type="button" onClick={closeEditor}>Cancelar</button></div>
        </form>:renderCart()}
          </BottomSheet>}
        </div>}

        {pending.length>0&&<div><h3>Pedidos locais pendentes</h3>{pending.filter(p=>p.p_id!==reviewing).map(p=><article key={p.p_id}><div>{tableName(p.p_atendimento)} · {p.p_itens.length} item(ns)<p>{p.erro ?? (p.conferir?'Conferindo se chegou…':'Aguardando confirmação do servidor')}</p></div>
          {p.erro&&<div className="operation-actions"><button disabled={busy||syncing.current} onClick={()=>void run(async()=>{
            setPending(await updateLocal<Pending[]>(key+'/fila',queue=>(queue??[]).map(x=>x.p_id===p.p_id?{...x,erro:undefined}:x)));
          })}>Tentar novamente</button>{/Preço atualizado|indisponível|encerrado|Confira as escolhas/.test(p.erro)&&<button className='ghost' disabled={busy||!online||syncing.current} onClick={()=>void run(()=>reviewOrder(p))}>Revisar pedido</button>}<button className="ghost" disabled={busy||syncing.current} onClick={()=>void run(async()=>{
            setPending(await updateLocal<Pending[]>(key+'/fila',queue=>(queue??[]).filter(x=>x.p_id!==p.p_id)));
          })}>Descartar</button></div>}</article>)}</div>}
      </>}
      {view==='Fila'&&!cashier&&<div className='orders-toolbar'>
        {manager&&<><label>Buscar pedidos<input type="search" placeholder="Mesa, pedido ou produto" value={orderSearch} onChange={e=>setOrderSearch(e.target.value)}/></label>
        <label>Status<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="">Em andamento</option>{Object.entries(statusLabel).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label></>}
        <details className="order-extra-filters"><summary>{sector||period||mesaFilter||employeeFilter?'Mais filtros · ativos':'Mais filtros'}</summary><div className="order-extra-fields"><label>Setor<select value={sector} onChange={e=>setSector(e.target.value)}><option value="">Todos os setores autorizados</option>{data.setores.filter(s=>!production||data.pedido_itens.some(i=>i.setor_id===s.id)).map(s=><option key={s.id} value={s.id}>{s.nome}</option>)}</select></label>
        {manager&&<><label>Período<select value={period} onChange={e=>{periodDays.current=e.target.value;setPeriod(e.target.value);void refresh().catch(error=>setMessage(errorText(error)));}}>
          <option value="">Fila atual e histórico recente</option><option value="1">Últimas 24 horas</option><option value="7">Últimos 7 dias</option><option value="30">Últimos 30 dias</option>
        </select></label>
        <label>Mesa<select value={mesaFilter} onChange={e=>setMesaFilter(e.target.value)}><option value="">Todas</option>{data.mesas.map(mesa=><option key={mesa.id} value={mesa.id}>{mesa.nome}</option>)}</select></label>
        <label>Funcionário<select value={employeeFilter} onChange={e=>setEmployeeFilter(e.target.value)}><option value="">Todos</option>{data.usuarios.filter(user=>data.pedidos.some(order=>order.garcom_id===user.id)).map(user=><option key={user.id} value={user.id}>{user.nome}</option>)}</select></label>
        <SlidingTabs as="div" className="view-toggle" label="Visualização">
          <button title="Lista" aria-label="Lista" aria-pressed={layout==='list'} className="ghost icon-button" onClick={()=>setLayout('list')}><Icon name="list"/></button>
          <button title="Kanban" aria-label="Kanban" aria-pressed={layout==='board'} className="ghost icon-button" onClick={()=>setLayout('board')}><Icon name="board"/></button>
        </SlidingTabs></>}</div></details>
      </div>}
      {history&&<label>Mesa<select value={historyMesa} onChange={e=>setHistoryMesa(e.target.value)}><option value=''>Todas as mesas</option>{data.mesas.map(m=><option key={m.id} value={m.id}>{m.nome}</option>)}</select></label>}
      {view==='Meus pedidos'&&waiterView&&<ul className="admin-records">
        {data.mesas.map(m=>({mesa:m,active:tableService(m.id)})).filter(({active})=>active?.garcom_responsavel_id===id).map(({mesa,active})=>active&&
          <li key={active.id}><div><strong>{mesa.nome}</strong><p>{money.format(tabTotal(active.id))} nos seus pedidos · {active.pagamento_solicitado_em?'Aguardando pagamento':'Em atendimento'}</p></div><button className="ghost" onClick={()=>{setView('Mesas');setService(active.id);}}>Abrir comanda</button></li>)}
      </ul>}
      {(view==='Balcão'||perfil==='CAIXA'&&view==='Fila')&&items.length===0&&<p className="admin-empty">Nenhum item pronto para entregar.</p>}
      {(view==='Meus pedidos'||view==='Fila'&&layout==='list'&&!cashier||view==='Histórico')&&items.length===0&&<p className='admin-empty'>Nenhum pedido nesta visualização.</p>}
      {['Fila','Balcão','Histórico','Meus pedidos'].includes(view)&&(
        view==='Fila'&&counter
          ? <div className="order-board counter-board">{[
            {label:'Prontos para entregar',status:'PRONTO',cards:items.filter(item=>item.status==='PRONTO'),empty:'Nenhum item pronto para entregar.'},
            {label:'Em produção',status:'PREPARANDO',cards:items.filter(item=>item.status!=='PRONTO'),empty:'Nenhum item aguardando preparo.'},
          ].map(group=><section className="order-column" key={group.label} data-stage={group.status}>
            <h3>{group.label} <span>{group.cards.length}</span></h3>
            {group.cards.length?group.cards.map(renderTicket):<p className="admin-empty">{group.empty}</p>}
          </section>)}</div>
          : view==='Fila'&&(kitchenDisplay||layout==='board')&&!statusFilter
          ? <div className="order-board">{activeStages.map(stage=>{
            const cards=items.filter(item=>item.status===stage);
            return <section className="order-column" key={stage} data-stage={stage}><h3>{stageNames[stage]} <span>{cards.length}</span></h3>
              {cards.length?cards.map(renderTicket):<p className="admin-empty">Sem itens nesta etapa.</p>}
            </section>;
          })}</div>
          : <div className={'item-grid'+(view==='Fila'?' order-list':'')}>{items.map(renderTicket)}</div>
      )}

    </>}
  </section>;
}























