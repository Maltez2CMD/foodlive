import { SlidingTabs, TextState } from './Motion';
﻿import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Icon, Skeleton } from './Design';
import type { IconName } from './Design';
import { saleMoney } from './DailySales';
import { ThermalReceipt } from './ThermalReceipt';
import { QrOrders } from './QrOrders';
import { focusForm } from './formFocus';

export const cashMethods={DINHEIRO:'Dinheiro',PIX:'Pix',DEBITO:'Cartão de débito',CREDITO:'Cartão de crédito',OUTRO:'Outro'} as const;
type CashMethod=keyof typeof cashMethods;
const paymentIcons:Record<CashMethod,IconName>={DINHEIRO:'cash',PIX:'pix',DEBITO:'card',CREDITO:'card',OUTRO:'more'};
export function PaymentLabel({method}:{method:CashMethod}){
  return <span className="with-icon"><Icon name={paymentIcons[method]}/>{cashMethods[method]}</span>;
}
export const currency=(value:unknown)=>saleMoney.format(Number(value??0));
export const localTime=(date:string)=>new Date(date).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'});
export const errorMessage=(error:unknown)=>{
  if(error&&typeof error==='object'&&'code' in error&&error.code==='PGRST202')return 'Aplique as migrações de comandas e caixa no Supabase.';
  return error&&typeof error==='object'&&'message' in error?String(error.message):String(error);
};
export async function call(db:SupabaseClient,name:string,args:Record<string,unknown>){
  const {data,error}=await db.rpc(name,args);
  if(error)throw error;
  return data;
}
export function newOperationId(){
  if(typeof crypto.randomUUID==='function')return crypto.randomUUID();
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64; bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

type Table={id:string;nome:string;ativo:boolean;capacidade:number|null;ambiente:string|null;comanda:string|null;aberto_em:string|null;pagamento_solicitado_em:string|null;total:number|null;pago:number|null;pedidos_ativos:number;atendente:string|null;responsavel_definido?:boolean};
type ClosedTab={id:string;mesa_id:string;mesa:string;encerrado_em:string;cancelado_em:string|null;pago:number;atendente:string|null};
type Item={id:string;nome:string;quantidade:number;preco:number;status:string;setor:string;direto_na_conta:boolean;observacoes:string|null;preparo_segundos?:number;adicionais:{nome:string;preco:number}[]};
type Pedido={id:string;criado_em:string;atendente:string;itens:Item[]};
type Payment={id:string;valor:number;forma:keyof typeof cashMethods;criado_em:string;estornado_em:string|null;motivo_estorno?:string;dinheiro_entregue?:number|null};
type Details={
  comanda:{id:string;aberto_em:string;encerrado_em:string|null;cancelado_em?:string|null;pagamento_solicitado_em:string|null;clientes:number|null;desconto:number;servico:number}|null;
  valores:{subtotal:number;total:number;pago:number;pendentes:number}|null;
  pedidos:Pedido[];pagamentos:Payment[];
  historico:{criado_em:string;acao:string;descricao:string;operador:string|null}[];
  anteriores:{id:string;aberto_em:string;encerrado_em:string;total:number;pago:number}[];
};
const statuses={NOVO:'Recebido',PREPARANDO:'Em preparo',PRONTO:'Pronto',ENTREGUE:'Entregue',CANCELADO:'Cancelado',RECUSADO:'Recusado'} as const;
const itemStatus=(item:Item)=>item.direto_na_conta&&item.status==='ENTREGUE'?'Na conta':statuses[item.status as keyof typeof statuses]??item.status;
function orderStatus(items:Item[]){
  if(items.some(item=>item.status==='PREPARANDO'))return 'Em preparo';
  if(items.some(item=>item.status==='NOVO'))return 'Recebido';
  if(items.some(item=>item.status==='PRONTO'))return 'Pronto';
  if(items.some(item=>item.status==='ENTREGUE'))return items.every(item=>item.direto_na_conta)?'Na conta':'Concluído';
  return 'Cancelado ou recusado';
}
const amount=(item:Item)=>item.quantidade*(Number(item.preco)+item.adicionais.reduce((sum,x)=>sum+Number(x.preco),0));
const kind=(table:Table)=>table.pagamento_solicitado_em?'payment':table.comanda?'occupied':table.ativo?'free':'inactive';
const tableStatus={payment:'Aguardando pagamento',occupied:'Ocupada',free:'Disponível',inactive:'Indisponível'};
const minutes=(value:string|null,now:number)=>value?Math.max(0,Math.floor((now-Date.parse(value))/60000)):0;

export function Drawer({title,children,onClose}:{title:string;children:ReactNode;onClose:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const element=dialog.current;
    element?.showModal();
    return ()=>{if(element?.open)element.close();};
  },[]);
  return <dialog ref={dialog} className="sheet-dialog" aria-labelledby="drawer-title" onCancel={e=>{e.preventDefault();onClose();}}>
    <div className="sheet-heading"><h2 id="drawer-title">{title}</h2><button type="button" className="ghost sheet-back" onClick={onClose}><Icon name="chevron"/>Voltar às mesas</button></div>
    <div className="sheet-body">{children}</div>
  </dialog>;
}

export function Tables({db,rid,restaurantName,canManage,canReceive,onOrder,onCash,initialTable,historyOnly=false}:{db:SupabaseClient;rid:string;restaurantName:string;canManage:boolean;canReceive:boolean;onOrder:(id:string)=>void;onCash:()=>void;initialTable?:string;historyOnly?:boolean}){
  const [rows,setRows]=useState<Table[]>();
  const [selected,setSelected]=useState(initialTable??'');
  const [historical,setHistorical]=useState<string>();
  const [details,setDetails]=useState<Details>();
  const [tab,setTab]=useState<'Consumo'|'Pedidos'|'Histórico'|'Pagamento'>(initialTable&&canReceive?'Pagamento':'Consumo');
  const [search,setSearch]=useState('');
  const [closedTabs,setClosedTabs]=useState<ClosedTab[]>();
  const [historyError,setHistoryError]=useState('');
  const [status,setStatus]=useState('');
  const [room,setRoom]=useState('');
  const [error,setError]=useState('');
  const [detailError,setDetailError]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [connection,setConnection]=useState(false);
  const [now,setNow]=useState(Date.now());
  const [sound,setSound]=useState(false);
  const [action,setAction]=useState('');
  const [staff,setStaff]=useState<{id:string;nome:string}[]>([]);
  const [method,setMethod]=useState<keyof typeof cashMethods|''>('');
  const [partial,setPartial]=useState(false);
  const [paymentAmount,setPaymentAmount]=useState('');
  const [cashTendered,setCashTendered]=useState('');
  const [splitView,setSplitView]=useState(()=>matchMedia('(min-width: 72rem)').matches);
  useEffect(()=>{
    const media=matchMedia('(min-width: 72rem)');
    const update=()=>setSplitView(media.matches);
    media.addEventListener('change',update);
    return ()=>media.removeEventListener('change',update);
  },[]);
  const audio=useRef<AudioContext|null>(null);
  const previous=useRef<Set<string>|undefined>(undefined);
  const paymentKey=useRef('');
  const paymentSignature=useRef('');
  const inFlight=useRef(false);
  const selectedRef=useRef(selected);
  const request=useRef(0);
  selectedRef.current=selected;
  const table=rows?.find(row=>row.id===selected);

  async function refresh(){
    const data=await call(db,'planta_mesas',{p_restaurante:rid}) as Table[];
    const pending=new Set(data.filter(row=>row.pagamento_solicitado_em).map(row=>row.id));
    if(previous.current&&[...pending].some(id=>!previous.current!.has(id))&&audio.current?.state==='running'){
      const oscillator=audio.current.createOscillator();
      const gain=audio.current.createGain();
      gain.gain.value=.1;
      oscillator.frequency.value=620;
      oscillator.connect(gain).connect(audio.current.destination);
      oscillator.start();oscillator.stop(audio.current.currentTime+.22);
    }
    previous.current=pending;
    setRows(data);setError('');
  }
  async function refreshDetails(mesa=selected,history=historical){
    if(!mesa)return;
    const generation=++request.current;
    try{
      const data=await call(db,'comanda_detalhes',{p_restaurante:rid,p_mesa:mesa,p_comanda:history??null});
      if(generation===request.current&&selectedRef.current===mesa){setDetails(data as Details);setDetailError('');}
    }catch(error){
      if(generation===request.current&&selectedRef.current===mesa)setDetailError(errorMessage(error));
    }
  }
  useEffect(()=>{
    let debounce:ReturnType<typeof setTimeout>|undefined;
    const update=()=>{void refresh().catch(e=>setError(errorMessage(e)));};
    const realtime=db.channel('planta-'+rid+'-'+newOperationId());
    for(const table of ['mesas','atendimentos','pedido_itens','pagamentos_comanda','eventos_comanda']){
      realtime.on('postgres_changes',{event:'*',schema:'public',table,filter:'restaurante_id=eq.'+rid},()=>{
        clearTimeout(debounce);debounce=setTimeout(update,220);
      });
    }
    realtime.subscribe(state=>{setConnection(state==='SUBSCRIBED');if(state==='SUBSCRIBED')update();});
    update();
    window.addEventListener('online',update);
    const offline=()=>setConnection(false);
    window.addEventListener('offline',offline);
    const timer=setInterval(()=>{setNow(Date.now());update();},30000);
    return ()=>{clearInterval(timer);clearTimeout(debounce);window.removeEventListener('online',update);window.removeEventListener('offline',offline);void db.removeChannel(realtime);};
  },[db,rid]);
  useEffect(()=>{
    setDetails(undefined);setDetailError('');setAction('');
    setMethod('');setPartial(false);setCashTendered('');setPaymentAmount('');
    void refreshDetails();
  },[selected,historical,rid]);
  useEffect(()=>{if(selected&&!historical&&rows)void refreshDetails();},[rows]);
  useEffect(()=>{
    if(!historyOnly)return;
    let current=true;
    const timer=setTimeout(()=>{
      void call(db,'historico_comandas',{p_busca:search.trim().replace(/^#/,'')}).then(data=>{
        if(current){setClosedTabs(data??[]);setHistoryError('');}
      }).catch(()=>{if(current)setHistoryError('Não foi possível consultar o histórico.');});
    },180);
    return ()=>{current=false;clearTimeout(timer);};
  },[db,rid,historyOnly,search,rows]);

  function select(id:string){
    setMessage('');setHistorical(undefined);setAction('');
    const row=rows?.find(row=>row.id===id);
    setTab(row?.pagamento_solicitado_em||canReceive&&!canManage&&row?.comanda?'Pagamento':'Consumo');
    setSelected(id);
  }
  function execute(task:()=>Promise<void>,success:string){
    if(inFlight.current)return;
    inFlight.current=true;
    setBusy(true);setDetailError('');setMessage('');
    void task().then(async()=>{setMessage(success);await Promise.all([refresh(),refreshDetails()]);})
      .catch(error=>setDetailError(errorMessage(error))).finally(()=>{inFlight.current=false;setBusy(false);});
  }
  const current=details?.comanda;
  const values=details?.valores;
  const open=!!current&&!current.encerrado_em;
  const balance=Math.max(0,Math.round(Number(values?.total??0)*100)-Math.round(Number(values?.pago??0)*100))/100;
  const valueToReceive=partial?Number(paymentAmount):balance;
  const closesAccount=Math.round(valueToReceive*100)===Math.round(balance*100);
  function operate(acao:string,dados:Record<string,unknown>={},success='Comanda atualizada.'){
    if(!current)return;
    execute(async()=>{
      await call(db,'operar_comanda',{p_comanda:current.id,p_acao:acao,p_dados:dados});
      setAction('');
      if(acao==='TRANSFERIR')select(String(dados.mesa_id));
    },success);
  }
  function form(event:FormEvent<HTMLFormElement>,submit:(fields:FormData)=>void){
    event.preventDefault();submit(new FormData(event.currentTarget));
  }
  const visible=(rows??[]).filter(row=>[row.nome,row.comanda,row.atendente].join(' ').toLocaleLowerCase('pt-BR').includes(search.trim().replace(/^#/,'').toLocaleLowerCase('pt-BR'))&&
    (!status||kind(row)===status)&&(!room||row.ambiente===room)).sort((a,b)=>Number(kind(b)==='payment')-Number(kind(a)==='payment'));
  const rooms=[...new Set((rows??[]).map(row=>row.ambiente).filter(Boolean))] as string[];
  const lineItems=details?.pedidos.flatMap(order=>order.itens)??[];
  const readyItems=lineItems.filter(item=>item.status==='PRONTO');
  const preparingItems=lineItems.filter(item=>item.status==='NOVO'||item.status==='PREPARANDO');
  const canReopen=!!current?.pagamento_solicitado_em&&Number(values?.pago)===0;
  const canAdjust=canManage&&Number(values?.pago)===0;
  const canCancel=canReceive&&Number(values?.pago)===0&&lineItems.every(item=>['CANCELADO','RECUSADO'].includes(item.status));

  const tableList=<>
    <div className="page-title"><div><h1>{historyOnly?'Histórico de comandas':'Mesas e comandas'}</h1></div>
      <div className="operation-actions">
        <span className="connection-badge" data-online={connection} role="status"><TextState text={!navigator.onLine?'Sem internet':connection?'Tempo real conectado':'Atualização periódica'}/></span>
        {!historyOnly&&!sound&&<button className="ghost" onClick={()=>{audio.current??=new AudioContext();void audio.current.resume().then(()=>setSound(true)).catch(e=>setError(errorMessage(e)));}}>Ativar som</button>}
      </div>
    </div>
    {error&&<p className="notice" role="alert">{error} <button className="ghost" onClick={()=>void refresh().catch(e=>setError(errorMessage(e)))}>Tentar novamente</button></p>}
    {historyOnly?<section className="report-card">
      <label>Buscar comanda<input type="search" placeholder="Mesa, comanda ou atendente" value={search} onChange={e=>setSearch(e.target.value)}/></label>
      {historyError?<p className="notice" role="alert">{historyError}</p>:!closedTabs?<Skeleton label="Carregando histórico…"/>:
        closedTabs.length?<ul className="admin-records">{closedTabs.map(entry=><li key={entry.id}>
          <div><strong>{entry.mesa} · #{entry.id.slice(0,8)}</strong><p>{localTime(entry.encerrado_em)} · {entry.cancelado_em?'Cancelada':currency(entry.pago)}{entry.atendente?' · '+entry.atendente:''}</p></div>
          <button className="ghost" disabled={!rows} onClick={()=>{select(entry.mesa_id);setHistorical(entry.id);setTab('Pagamento');}}>Consultar comanda</button>
        </li>)}</ul>:<p className="admin-empty">Nenhuma comanda encontrada.</p>}
    </section>:!rows&&!error?<Skeleton label="Carregando mesas…"/>:rows&&<>
      <SlidingTabs as="div" className="task-nav checkout-filters" label="Filtrar por situação">
        {[['','Todas'],['payment','Aguardando pagamento'],['occupied','Em atendimento'],['free','Livres']].map(([value,label])=>
          <button type="button" key={value} className="ghost" aria-pressed={status===value} onClick={()=>setStatus(value)}>{label} <span>{value?rows.filter(row=>kind(row)===value).length:rows.length}</span></button>)}
      </SlidingTabs>
      <div className="orders-toolbar table-filters">
        <label>Buscar comanda<input type="search" placeholder="Mesa, comanda ou atendente" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        {rooms.length>0&&<label>Ambiente<select value={room} onChange={e=>setRoom(e.target.value)}><option value="">Todos</option>{rooms.map(name=><option key={name}>{name}</option>)}</select></label>}
      </div>
      {visible.length===0&&<p className="admin-empty">{rows.length?'Nenhuma mesa com esses filtros.':'Nenhuma mesa cadastrada.'}</p>}
      <div className="table-cards">{visible.map(row=><button className="ghost table-card" type="button" key={row.id} disabled={busy} aria-pressed={selected===row.id} onClick={()=>select(row.id)}>
        <div className="table-card-heading"><Icon name="tables"/><strong>{row.nome}</strong></div>
        <span className="table-state" data-state={kind(row)}>{tableStatus[kind(row)]}</span>
        <span className="table-secondary">{[row.ambiente,row.capacidade&&row.capacidade+' lugares'].filter(Boolean).join(' · ')}</span>
        {row.comanda&&<><div className="table-card-footer"><strong>{currency(row.total)}</strong><span>{minutes(row.aberto_em,now)} min</span></div>
          <span className="table-secondary">{row.atendente||(row.responsavel_definido===false?'Sem responsável':'Comanda aberta')}</span></>}
      </button>)}</div>
    </>}
  </>;
  const tableDetails=selected&&table&&<>
      {detailError&&<p ref={focusForm} tabIndex={-1} role="alert" className="notice checkout-payment-region">{detailError} {canReceive&&detailError.includes('Abra o caixa')&&<button type="button" className="ghost" onClick={onCash}>Ir ao caixa</button>}</p>}
      {message&&<p role="status" className="access-success">{message}</p>}
      {!details?!detailError&&<Skeleton label="Consultando comanda…"/>:<>
        <div className="sheet-context">
          <span className="table-state" data-state={kind(table)}>{historical?current?.cancelado_em?'Comanda cancelada':'Comanda encerrada':tableStatus[kind(table)]}</span>
          {current&&<p>Comanda #{current.id.slice(0,8)} · {localTime(current.aberto_em)}{open?' · '+minutes(current.aberto_em,now)+' min':''}
            {current.clientes?' · '+current.clientes+' clientes':''}</p>}
          {current&&!historical&&<p><strong>Responsável</strong> {table.atendente||'Sem responsável'}</p>}
          {historical&&!historyOnly&&<button className="ghost" onClick={()=>setHistorical(undefined)}>Voltar à comanda atual</button>}
        </div>
        <SlidingTabs className="task-nav sheet-tabs" label="Detalhes da mesa">{(['Consumo','Pedidos','Histórico','Pagamento'] as const).map(name=><button className={tab===name?'':'ghost'} key={name} aria-pressed={tab===name} onClick={()=>{setTab(name);setAction('');}}>{name}</button>)}</SlidingTabs>
        {!historyOnly&&!historical&&<QrOrders key={selected} db={db} mesa={selected}/>}
        {!current&&tab!=='Histórico'&&<div className="admin-empty">
          {table.ativo?'Mesa sem comanda aberta.':'Mesa indisponível.'}
          {table.ativo&&(canManage||canReceive)&&<p><button disabled={busy} onClick={()=>execute(async()=>{await call(db,'abrir_atendimento',{p_mesa:table.id});},'Comanda aberta.')}>Abrir comanda</button></p>}
        </div>}
        {current&&tab==='Consumo'&&<>
          {!lineItems.length&&<p className="admin-empty">Nenhum produto lançado nesta comanda.</p>}
          <ul className="admin-records">{lineItems.map(item=><li key={item.id}>
            <div><strong>{item.quantidade} × {item.nome}</strong><p>{currency(item.preco)} por unidade{item.adicionais.map(a=>' · '+a.nome+' '+currency(a.preco)).join('')}{item.observacoes?' · '+item.observacoes:''}</p></div>
            <span className="order-tag" data-order-status={item.status}>{itemStatus(item)}</span><strong>{currency(['CANCELADO','RECUSADO'].includes(item.status)?0:amount(item))}</strong>
            {open&&canManage&&item.status==='NOVO'&&<button className="ghost" disabled={busy} onClick={()=>setAction('observacao:'+item.id)}>Observação</button>}
            {open&&canManage&&(['NOVO','PREPARANDO','PRONTO'].includes(item.status)||item.direto_na_conta&&item.status==='ENTREGUE')&&
              <button className="ghost" disabled={busy} onClick={()=>setAction('cancelar:'+item.id)}>Cancelar item</button>}
          </li>)}</ul>
          {(action.startsWith('observacao:')||action.startsWith('cancelar:'))&&<form ref={focusForm} className="sheet-form" key={action} onSubmit={e=>form(e,data=>{
            const [mode,item]=action.split(':');
            execute(async()=>{
              await call(db,'operar_item_comanda',{p_item:item,p_acao:mode==='cancelar'?'CANCELAR':'OBSERVAR',p_texto:String(data.get('texto')??'')});
              setAction('');
            },mode==='cancelar'?'Item cancelado.':'Observação atualizada.');
          })}>
            <label>{action.startsWith('cancelar:')?'Motivo do cancelamento':'Observação'}
              <input name="texto" maxLength={500} required={action.startsWith('cancelar:')}
                defaultValue={action.startsWith('observacao:')?lineItems.find(item=>item.id===action.split(':')[1])?.observacoes??'':undefined}/>
            </label>
            <div className="operation-actions"><button disabled={busy}>{action.startsWith('cancelar:')?'Confirmar cancelamento':'Salvar observação'}</button>
              <button type="button" className="ghost" disabled={busy} onClick={()=>setAction('')}>Voltar</button></div>
          </form>}
          {values&&<dl className="tab-totals"><div><dt>Subtotal</dt><dd>{currency(values.subtotal)}</dd></div><div><dt>Desconto</dt><dd>{currency(current.desconto)}</dd></div><div><dt>Serviço</dt><dd>{currency(current.servico)}</dd></div><div><dt>Total</dt><dd>{currency(values.total)}</dd></div></dl>}
          {open&&(canManage||canReceive)&&<div className="operation-actions">
            <button disabled={busy||!!current.pagamento_solicitado_em} onClick={()=>onOrder(selected)}>Adicionar pedido</button>
            {canManage&&<button className="ghost" disabled={busy} onClick={()=>setAction(action==='transfer'?'':'transfer')}>Transferir mesa</button>}
            <button className="ghost" disabled={busy} onClick={()=>setAction(action==='guests'?'':'guests')}>Clientes</button>
          </div>}
          {open&&<button className="ghost" disabled={busy} onClick={()=>execute(async()=>{
            setStaff(await call(db,'garcons_para_transferencia',{})??[]);
            setAction('responsavel');
          },'')}>{table.responsavel_definido===false?'Definir responsável':'Trocar garçom'}</button>}
          {action==='responsavel'&&<form ref={focusForm} className="sheet-form" onSubmit={e=>form(e,data=>execute(async()=>{
            await call(db,'transferir_responsavel',{p_comanda:current.id,p_garcom:data.get('garcom'),p_motivo:data.get('motivo')});
            setAction('');
          },'Garçom responsável atualizado.'))}>
            <label>Garçom<select name="garcom" defaultValue="" required><option value="">{staff.length?'Selecione':'Nenhum garçom ativo'}</option>{staff.map(user=><option key={user.id} value={user.id}>{user.nome}</option>)}</select></label>
            <label>Motivo<input name="motivo" minLength={2} maxLength={240} required/></label>
            <button disabled={busy||!staff.length}>Salvar responsável</button>
          </form>}
          {open&&values&&<div className="tab-checkout-action"><strong>Saldo {currency(balance)}</strong><button onClick={()=>{setAction('');setTab('Pagamento');}}>Ir ao pagamento</button></div>}
          {action==='transfer'&&<form ref={focusForm} className="sheet-form" onSubmit={e=>form(e,data=>operate('TRANSFERIR',{mesa_id:data.get('mesa')},'Comanda transferida.'))}><label>Mesa disponível<select name="mesa" required defaultValue=""><option value="">Selecione</option>{rows?.filter(t=>t.ativo&&!t.comanda).map(t=><option key={t.id} value={t.id}>{t.nome}</option>)}</select></label><button disabled={busy}>Confirmar transferência</button></form>}
          {action==='guests'&&<form ref={focusForm} className="sheet-form" onSubmit={e=>form(e,data=>operate('CLIENTES',{clientes:Number(data.get('clientes'))}))}><label>Quantidade de clientes<input name="clientes" type="number" min="1" max="500" defaultValue={current.clientes??undefined} required/></label><button disabled={busy}>Salvar</button></form>}
        </>}
        {current&&tab==='Pedidos'&&<div className="sheet-order-list">
          {!details.pedidos.length&&<p className="admin-empty">Nenhum pedido enviado.</p>}
          {details.pedidos.map(order=><details key={order.id}><summary>Pedido #{order.id.slice(0,8)} · {localTime(order.criado_em)} · {order.atendente}<span className="order-tag">{orderStatus(order.itens)}</span></summary>
            <ul className="admin-records">{order.itens.map(item=><li key={item.id}><div><strong>{item.quantidade} × {item.nome}</strong>
              <p>{item.setor} · {itemStatus(item)}{item.preparo_segundos==null?'':' · '+Math.floor(item.preparo_segundos/60)+' min de preparo'}{item.adicionais.length?' · '+item.adicionais.map(a=>a.nome).join(', '):''}{item.observacoes?' · '+item.observacoes:''}</p></div>
              <strong>{currency(['CANCELADO','RECUSADO'].includes(item.status)?0:amount(item))}</strong></li>)}</ul>
          </details>)}
        </div>}
        {tab==='Histórico'&&<>
          {details.historico.length>0&&<ol className="sheet-timeline">{details.historico.map((event,index)=><li key={event.criado_em+'-'+index}><strong>{event.acao}</strong><p>{localTime(event.criado_em)}{event.operador?' · '+event.operador:''}{event.descricao?' · '+event.descricao:''}</p></li>)}</ol>}
          {!details.historico.length&&<p className="admin-empty">Nenhum evento para exibir.</p>}
          <h3>Comandas anteriores</h3>
          {!details.anteriores.length&&<p>Ainda não há comandas encerradas nesta mesa.</p>}
          <ul className="admin-records">{details.anteriores.map(old=><li key={old.id}><div><strong>#{old.id.slice(0,8)}</strong><p>{localTime(old.encerrado_em)} · Recebido {currency(old.pago)}</p></div><button className="ghost" onClick={()=>{setHistorical(old.id);setTab('Pagamento');}}>Consultar</button></li>)}</ul>
        </>}
        {current&&values&&tab==='Pagamento'&&<section ref={focusForm} className="checkout-payment-region" tabIndex={-1} aria-label="Pagamento da comanda">
          <dl className="tab-totals checkout-totals"><div><dt>Total da conta</dt><dd>{currency(values.total)}</dd></div><div><dt>Já recebido</dt><dd>{currency(values.pago)}</dd></div><div><dt>A receber</dt><dd>{currency(balance)}</dd></div></dl>
          {Number(values.pago)>0&&<p>Pago em {Array.from(new Set(details.pagamentos.filter(payment=>!payment.estornado_em).map(payment=>cashMethods[payment.forma]))).join(', ')}</p>}
          {open&&values.pendentes>0&&<div className="checkout-delivery">
            <p className="checkout-next" role="status">{readyItems.length?'Confirme a entrega após servir os itens prontos.':'Aguarde a produção e a entrega para registrar o pagamento.'}</p>
            {readyItems.length>0&&<div className="sheet-form checkout-ready">
              <h3 className="with-icon"><Icon name="counter"/>Prontos para entregar</h3>
              <ul className="admin-records">{readyItems.map(item=><li key={item.id}>
                <div><strong>{item.quantidade} × {item.nome}</strong><p>{item.setor}</p></div>
                {canReceive&&<button type="button" className="with-icon" disabled={busy} onClick={()=>execute(async()=>{
                  await call(db,'movimentar_item',{p_item:item.id,p_acao:'ENTREGUE'});
                },'Entrega confirmada.')}><Icon name="check"/>Confirmar entrega</button>}
              </li>)}</ul>
            </div>}
            {preparingItems.length>0&&<div className="sheet-form checkout-preparing">
              <h3 className="with-icon"><Icon name="clock"/>Aguardando produção</h3>
              <ul className="admin-records">{preparingItems.map(item=><li key={item.id}>
                <strong>{item.quantidade} × {item.nome}</strong><span className="order-tag" data-order-status={item.status}>{itemStatus(item)} · {item.setor}</span>
              </li>)}</ul>
            </div>}
          </div>}
          {open&&canReceive&&balance>0&&values.pendentes===0&&!action&&<form ref={focusForm} className="sheet-form checkout-payment" onSubmit={event=>{
            event.preventDefault();
            if(inFlight.current||!method||valueToReceive<=0||valueToReceive>balance)return;
            const cash=method==='DINHEIRO'&&cashTendered?Number(cashTendered):null;
            const signature=JSON.stringify([current.id,valueToReceive,method,cash,closesAccount]);
            if(paymentSignature.current!==signature){paymentSignature.current=signature;paymentKey.current=newOperationId();}
            execute(async()=>{
              await call(db,closesAccount?'receber_e_fechar_comanda':'receber_comanda_v1',{
                p_id:paymentKey.current,p_comanda:current.id,p_valor:valueToReceive,p_forma:method,p_dinheiro_entregue:cash,
              });
              paymentSignature.current='';
              setMethod('');setPartial(false);setPaymentAmount('');setCashTendered('');
              if(closesAccount)setHistorical(current.id);
            },closesAccount?'Pagamento registrado. Mesa liberada.':'Pagamento parcial registrado.');
          }}>
            <fieldset disabled={busy}>
              <legend>Registrar pagamento</legend>
              <p>Após receber no caixa ou na maquininha, escolha a forma de pagamento.</p>
              <div className="checkout-methods">{(Object.keys(cashMethods) as CashMethod[]).map(value=><label key={value}>
                <input type="radio" name="forma" value={value} checked={method===value} onChange={()=>setMethod(value)} required/>
                <PaymentLabel method={value}/>
              </label>)}</div>
            </fieldset>
            <label className="checkout-partial"><input type="checkbox" checked={partial} disabled={busy} onChange={event=>setPartial(event.target.checked)}/> Dividir pagamento</label>
            {partial&&<label>Valor desta parte<input ref={focusForm} type="number" inputMode="decimal" min=".01" max={balance.toFixed(2)} step=".01" value={paymentAmount} disabled={busy} onChange={event=>setPaymentAmount(event.target.value)} required/></label>}
            {method==='DINHEIRO'&&<label>Dinheiro entregue (opcional)<input type="number" inputMode="decimal" min={valueToReceive.toFixed(2)} max="9999999999.99" step=".01" value={cashTendered} disabled={busy} onChange={event=>setCashTendered(event.target.value)}/></label>}
            {method==='DINHEIRO'&&cashTendered&&<p role="status">Troco <strong>{currency(Math.max(0,Math.round(Number(cashTendered)*100)-Math.round(valueToReceive*100))/100)}</strong></p>}
            <button disabled={busy||!method}>{busy?'Registrando…':closesAccount?'Registrar pagamento e fechar':'Registrar pagamento parcial'}</button>
          </form>}
          {open&&canReceive&&balance===0&&values.pendentes===0&&!action&&<button disabled={busy} onClick={()=>execute(async()=>{
            await call(db,'encerrar_atendimento',{p_atendimento:current.id});setHistorical(current.id);
          },'Comanda fechada. Mesa liberada.')}>Fechar comanda e liberar mesa</button>}
          {open&&!current.pagamento_solicitado_em&&!canReceive&&<button disabled={busy} onClick={()=>operate('SOLICITAR')}>Solicitar pagamento</button>}
          {open&&(canReopen||canAdjust||canCancel)&&<details className="checkout-options">
            <summary>Opções da comanda</summary>
            <div className="operation-actions">
              {canReopen&&<button className="ghost" disabled={busy} onClick={()=>operate('REABRIR')}>Reabrir para pedidos</button>}
              {canAdjust&&<button className="ghost" disabled={busy} onClick={()=>setAction(action==='ajuste'?'':'ajuste')}>Desconto e serviço</button>}
              {canCancel&&<button className="ghost" disabled={busy} onClick={()=>setAction(action==='cancelar-comanda'?'':'cancelar-comanda')}>Cancelar comanda</button>}
            </div>
          </details>}
          {details.pagamentos.length>0&&<details><summary>Recebimentos registrados ({details.pagamentos.length})</summary>
            <ul className="admin-records">{details.pagamentos.map(p=><li key={p.id}><div><strong><PaymentLabel method={p.forma}/> · {currency(p.valor)}</strong><p>{localTime(p.criado_em)}{p.estornado_em?' · Estornado'+(p.motivo_estorno?' · '+p.motivo_estorno:''):''}</p></div>
              {open&&(canManage||canReceive)&&!p.estornado_em&&<button className="ghost" disabled={busy} onClick={()=>setAction(action==='estorno:'+p.id?'':'estorno:'+p.id)}>Estornar</button>}
            </li>)}</ul>
          </details>}
          {action==='cancelar-comanda'&&<form ref={focusForm} className="sheet-form" onSubmit={e=>form(e,data=>execute(async()=>{
            await call(db,'operar_comanda',{p_comanda:current.id,p_acao:'CANCELAR_COMANDA',p_dados:{motivo:data.get('motivo')}});
            setHistorical(current.id);setAction('');
          },'Comanda cancelada.'))}><label>Motivo<input name="motivo" required minLength={2} maxLength={240}/></label><button disabled={busy}>Confirmar cancelamento</button></form>}
          {action==='ajuste'&&<form ref={focusForm} className="sheet-form" onSubmit={e=>form(e,data=>operate('AJUSTAR',{desconto:Number(data.get('desconto')),servico:Number(data.get('servico'))}))}>
            <label>Desconto em reais<input name="desconto" type="number" min={0} max={values.subtotal} step=".01" defaultValue={current.desconto} required/></label>
            <label>Serviço em reais<input name="servico" type="number" min={0} max={values.subtotal} step=".01" defaultValue={current.servico} required/></label><button disabled={busy}>Salvar ajuste</button>
          </form>}
          {action.startsWith('estorno:')&&<form ref={focusForm} key={action} className="sheet-form" onSubmit={e=>form(e,data=>{
            execute(async()=>{await call(db,'estornar_pagamento',{p_id:action.slice(8),p_motivo:String(data.get('motivo'))});setAction('');},'Pagamento estornado.');
          })}><label>Motivo do estorno<input name="motivo" minLength={2} maxLength={240} required/></label><button disabled={busy}>Confirmar estorno</button></form>}
          {canReceive&&values.pendentes===0&&!current.cancelado_em&&(open?lineItems.length>0:balance===0)&&<ThermalReceipt key={current.id+String(open)} restaurantId={rid} label={open?'Imprimir conferência da conta':'Comprovante não fiscal'} register={async(id,failed)=>await call(db,'registrar_impressao',{p_id:id,p_comanda:current.id,p_falha:failed})}>
            <div className="thermal-receipt-header">
              <h3>{restaurantName}</h3>
              <p>{open?'Conferência da conta':'Comprovante de pagamento'}</p>
              <p>DOCUMENTO NÃO FISCAL</p>
            </div>
            <p>{table.nome} · Comanda #{current.id.slice(0,8)}</p>
            <p>Atendentes {Array.from(new Set(details.pedidos.map(order=>order.atendente))).join(', ')||table.atendente||'Sem pedidos'}</p>
            <p>{open?'Em aberto desde':'Encerrada em'} {localTime(current.encerrado_em??current.aberto_em)}</p>
            <hr/>
            <p className="thermal-receipt-row"><strong>Itens</strong><strong>Valor</strong></p>
            {lineItems.filter(item=>!['CANCELADO','RECUSADO'].includes(item.status)).map(item=><p className="thermal-receipt-row" key={item.id}><span>{item.quantidade} × {item.nome}{item.adicionais.length>0&&<><br/>{item.adicionais.map(extra=>extra.nome).join(', ')}</>}</span><span>{currency(amount(item))}</span></p>)}
            <hr/>
            <p className="thermal-receipt-row"><span>Subtotal</span><span>{currency(values.subtotal)}</span></p>
            {Number(current.desconto)>0&&<p className="thermal-receipt-row"><span>Desconto</span><span>− {currency(current.desconto)}</span></p>}
            {Number(current.servico)>0&&<p className="thermal-receipt-row"><span>Serviço</span><span>{currency(current.servico)}</span></p>}
            <p className="thermal-receipt-row thermal-receipt-total"><span>Total</span><span>{currency(values.total)}</span></p>
            {details.pagamentos.filter(payment=>!payment.estornado_em).map(payment=><div key={payment.id}>
              <p className="thermal-receipt-row"><span>{cashMethods[payment.forma]}</span><span>{currency(payment.valor)}</span></p>
              {payment.dinheiro_entregue!=null&&<p className="thermal-receipt-row"><span>Troco</span><span>{currency(Number(payment.dinheiro_entregue)-Number(payment.valor))}</span></p>}
            </div>)}
            <p className="thermal-receipt-row"><span>Recebido</span><span>{currency(values.pago)}</span></p>
            <p className="thermal-receipt-row thermal-receipt-total"><span>{open?'A pagar':'Saldo'}</span><span>{currency(balance)}</span></p>
          </ThermalReceipt>}
        </section>}
      </>}
  </>;
  return <div className={splitView?'tables-module checkout-split':'tables-module'}>
    <div className="checkout-tables">{!historyOnly&&!selected&&<QrOrders db={db}/>}{tableList}</div>
    {splitView?<aside className="checkout-details" aria-label="Detalhes da comanda">
      {table&&tableDetails?<><div className="sheet-heading"><h2>{table.nome}</h2><button type="button" className="icon-button" aria-label="Limpar seleção" onClick={()=>setSelected('')}><Icon name="close"/></button></div><div className="sheet-body">{tableDetails}</div></>:<p>Selecione uma mesa para conferir a comanda.</p>}
    </aside>:table&&tableDetails&&<Drawer title={table.nome} onClose={()=>setSelected('')}>{tableDetails}</Drawer>}
  </div>;
}



