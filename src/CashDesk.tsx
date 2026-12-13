import { focusForm } from './formFocus';
import { TextState } from './Motion';
﻿import { useEffect,useRef,useState } from 'react';
import type { FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { call, cashMethods, currency, errorMessage, localTime, newOperationId, PaymentLabel } from './Comandas';
import { BottomSheet } from './BottomSheet';
import { Icon, Skeleton } from './Design';
import { watchChanges } from './realtime';
import './cash-desk.css';

type PendingTable={mesa_id:string;mesa:string;comanda_id:string;em_producao:boolean};
type Turn={id:string;abertura:number;aberto_em:string;fechado_em:string|null;valor_contado:number|null;passagem_turno?:{motivo:string;mesas:PendingTable[]}};
type Payment={id:string;valor:number;forma:keyof typeof cashMethods;criado_em:string;estornado_em:string|null};
type Move={id:string;tipo:string;valor:number;motivo:string;criado_em:string};
const actionTitles={ABRIR:'Abrir caixa',FECHAR:'Fechar caixa',SANGRIA:'Registrar sangria',SUPRIMENTO:'Registrar suprimento'};
type Action=keyof typeof actionTitles;
export function CashDesk({db,rid,onTables,canAuthorizeHandoff,canOperate}:{db:SupabaseClient;rid:string;onTables:(mesa?:string)=>void;canAuthorizeHandoff:boolean;canOperate:boolean}){
  const [queue,setQueue]=useState<{mesa_id:string;mesa:string;motivo:string;detalhe:string;desde:string}[]>();
  const [turns,setTurns]=useState<Turn[]>();
  const [chosen,setChosen]=useState('');
  const [payments,setPayments]=useState<Payment[]>([]);
  const [moves,setMoves]=useState<Move[]>([]);
  const [action,setAction]=useState<Action>();
  const [pendingTables,setPendingTables]=useState<PendingTable[]>();
  const [detailsTurn,setDetailsTurn]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [queueError,setQueueError]=useState('');
  const [message,setMessage]=useState('');
  const signature=useRef('');
  const key=useRef('');
  const loading=useRef(0);
  const active=turns?.find(turn=>!turn.fechado_em);
  const turn=turns?.find(row=>row.id===(chosen||active?.id));

  async function load(isCurrent=()=>true){
    const [{data,error},queueResult]=await Promise.all([
      db.from('caixas').select('*').eq('restaurante_id',rid).order('aberto_em',{ascending:false}).limit(60),
      db.rpc('fila_do_caixa'),
    ]);
    if(error)throw error;
    if(queueResult.error)throw queueResult.error;
    if(isCurrent()){setTurns(data??[]);setQueue(queueResult.data??[]);setQueueError('');}
  }
  useEffect(()=>{
    let current=true;
    const stop=watchChanges(db,rid,['caixas','atendimentos','mesas','pedido_itens'],()=>load(()=>current),e=>setQueueError(errorMessage(e)));
    return ()=>{current=false;stop();};
  },[rid,db]);
  useEffect(()=>{
    const run=++loading.current;
    setDetailsTurn('');
    if(!turn)return;
    const refresh=async()=>{
      const [p,m]=await Promise.all([
        db.from('pagamentos_comanda').select('*').eq('restaurante_id',rid).eq('caixa_id',turn.id).order('criado_em',{ascending:false}),
        db.from('movimentos_caixa').select('*').eq('restaurante_id',rid).eq('caixa_id',turn.id).order('criado_em',{ascending:false}),
      ]);
      if(run!==loading.current)return;
      if(p.error||m.error){setError(errorMessage(p.error??m.error));return;}
      setPayments(p.data??[]);setMoves(m.data??[]);
      setDetailsTurn(turn.id);
    };
    const stop=watchChanges(db,rid,['pagamentos_comanda','movimentos_caixa'],refresh,e=>setError(errorMessage(e)));
    return ()=>{stop();loading.current++;};
  },[turn?.id,rid,db]);
  const received=payments.filter(p=>!p.estornado_em);
  const totalReceived=received.reduce((sum,p)=>sum+Number(p.valor),0);
  const detailsReady=!!turn&&detailsTurn===turn.id;
  const expected=Number(turn?.abertura??0)+received.filter(p=>p.forma==='DINHEIRO').reduce((sum,p)=>sum+Number(p.valor),0)
    +moves.reduce((sum,m)=>sum+(m.tipo==='SANGRIA'?-1:1)*Number(m.valor),0);
  const queuedTables=new Map<string,{id:string;name:string;paymentRequested:boolean;ready:string[]}>();
  for(const entry of queue??[]){
    const table=queuedTables.get(entry.mesa_id)??{id:entry.mesa_id,name:entry.mesa,paymentRequested:false,ready:[]};
    if(entry.motivo==='Conta solicitada')table.paymentRequested=true;
    if(entry.motivo==='Pronto')table.ready.push(entry.detalhe);
    queuedTables.set(table.id,table);
  }
  const accounts=[...queuedTables.values()].filter(table=>table.paymentRequested);
  const deliveries=[...queuedTables.values()].filter(table=>table.ready.length&&!table.paymentRequested);
  const needsHandoff=!!pendingTables?.length;
  const canClose=!!pendingTables&&(!needsHandoff||canAuthorizeHandoff);
  async function loadPendingTables(){
    setPendingTables(undefined);
    const data=await call(db,'pendencias_fechamento_caixa',{});
    setPendingTables(data as PendingTable[]);
  }
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(busy||!action||(action==='FECHAR'&&(!canClose||!detailsReady||turn?.id!==active?.id)))return;
    const data=new FormData(event.currentTarget);
    const valor=Number(data.get('valor')), motivo=String(data.get('motivo')??'').trim();
    const request=JSON.stringify([action,valor,motivo,turn?.id]);
    if(signature.current!==request){key.current=newOperationId();signature.current=request;}
    const id=action==='FECHAR'?active?.id:key.current;
    if(!id)return;
    setBusy(true);setError('');setMessage('');
    const fields=action==='FECHAR'&&needsHandoff
      ? {valor,motivo,fundo_proximo_turno:Number(data.get('fundo')),comandas_conferidas:pendingTables?.map(table=>table.comanda_id)}
      : {valor,motivo};
    void call(db,'operar_caixa',{p_id:id,p_acao:action,p_dados:fields})
      .then(async()=>{
        setMessage(action==='FECHAR'?needsHandoff?'Passagem registrada. Próximo turno aberto.':'Caixa fechado.':action==='ABRIR'?'Caixa aberto.':'Movimento registrado.');
        signature.current='';setAction(undefined);
        if(action==='FECHAR')setChosen(id);
        await load();
        if(action==='SANGRIA'||action==='SUPRIMENTO'){
          const result=await db.from('movimentos_caixa').select('*').eq('restaurante_id',rid).eq('caixa_id',active?.id??'').order('criado_em',{ascending:false});
          if(result.error)throw result.error;
          setMoves(result.data??[]);
        }
      }).catch(e=>{
        setError(errorMessage(e));
        if(action==='FECHAR')void loadPendingTables().catch(failure=>setError(errorMessage(failure)));
      }).finally(()=>setBusy(false));
  }

  function startAction(next:Action){
    setError('');setMessage('');setAction(next);
    if(next==='FECHAR')void loadPendingTables().catch(e=>setError(errorMessage(e)));
  }

  function queueCards(tables:typeof accounts,payment:boolean){
    return <ul className="cash-entries">{tables.map(table=><li key={table.id}>
      <button type="button" className="ghost cash-entry" onClick={()=>onTables(table.id)}>
        <Icon name={payment?'cash':'counter'}/>
        <span><strong>{table.name}</strong><small>{table.ready.length?table.ready.join(' · '):'Conta solicitada pela equipe'}</small></span>
        <span className="cash-entry-action">{payment?table.ready.length?'Conferir entrega':'Abrir pagamento':'Confirmar entrega'}<Icon name="chevron" size={16}/></span>
      </button>
    </li>)}</ul>;
  }

  return <div className="cash-module">
    <div className="page-title"><div><h1>Caixa</h1><p>Acompanhe as contas das mesas e o dinheiro do turno.</p></div>
      <button className="ghost" onClick={()=>onTables()}><Icon name="tables"/>Contas das mesas</button>
    </div>
    {error&&!action&&<p role="alert" className="notice">{error}</p>}{message&&<p role="status" className="access-success">{message}</p>}
    {queueError&&<p role="alert" className="notice">{queueError} <button type="button" className="ghost" onClick={()=>void load().catch(e=>setQueueError(errorMessage(e)))}>Atualizar caixa</button></p>}
    {!turns&&!queueError&&<Skeleton label="Carregando caixa…"/>}
    {turns&&<div className="cash-workspace">
      {!active&&<div className="cash-open-banner">
        <div><strong>Caixa fechado</strong><p>Abra um turno para registrar pagamentos.</p></div>
        {canOperate&&<button disabled={busy} onClick={()=>{setChosen('');startAction('ABRIR');}}>Abrir caixa</button>}
      </div>}
      <section className="cash-queue">
        <h2>Fila do caixa</h2>
        <div className="cash-queue-group">
          <h3 className="with-icon"><Icon name="cash"/>Contas solicitadas <span>{accounts.length}</span></h3>
          {accounts.length?queueCards(accounts,true):<p className="cash-empty">Nenhuma mesa solicitou a conta.</p>}
        </div>
        <div className="cash-queue-group">
          <h3 className="with-icon"><Icon name="counter"/>Prontos para entrega <span>{deliveries.length}</span></h3>
          {deliveries.length?queueCards(deliveries,false):<p className="cash-empty">{accounts.some(table=>table.ready.length)?'As entregas pendentes estão junto das contas solicitadas.':'Nenhum item pronto para entregar.'}</p>}
        </div>
      </section>
      <section className="cash-turn">
        <div className="panel-heading"><h2 className="with-icon"><Icon name="cash"/>{turn?.fechado_em?'Turno consultado':'Turno do caixa'}</h2><span className="cash-state">{turn?.fechado_em?'Fechado':turn?'Aberto':'Sem turno aberto'}</span></div>
        {turn&&<><p className="cash-turn-date">Abertura · {localTime(turn.aberto_em)}</p>
          <dl className="cash-totals">
            <div className="cash-balance"><dt>Dinheiro esperado</dt><dd>{detailsReady?currency(expected):'—'}</dd></div>
            <div><dt>Fundo de abertura</dt><dd>{currency(turn.abertura)}</dd></div>
            <div><dt>Total recebido</dt><dd>{detailsReady?currency(totalReceived):'—'}</dd></div>
            {turn.valor_contado!==null&&<div><dt>Dinheiro contado</dt><dd>{currency(turn.valor_contado)}</dd></div>}
          </dl>
          {turn.passagem_turno&&<section><h3>Passagem de turno registrada</h3><p>{turn.passagem_turno.motivo}</p>
            <ul>{turn.passagem_turno.mesas.map(table=><li key={table.comanda_id}>{table.mesa}</li>)}</ul>
          </section>}
        </>}
        {turn?.fechado_em&&active&&<button className="ghost" onClick={()=>setChosen('')}>Voltar ao caixa atual</button>}
        {!turn&&<p className="cash-empty">Abra o caixa para começar a receber pagamentos.</p>}
        {turn&&!turn.fechado_em&&<div className="operation-actions">
          {canOperate&&<><button className="ghost" disabled={busy} onClick={()=>startAction('SUPRIMENTO')}>Adicionar dinheiro</button>
          <button className="ghost" disabled={busy} onClick={()=>startAction('SANGRIA')}>Retirar dinheiro</button></>}
          <button className="ghost" disabled={!detailsReady||busy} onClick={()=>startAction('FECHAR')}>Fechar turno</button>
        </div>}
      </section>
      {!!turns.length&&<section className="cash-history"><details open={chosen?true:undefined}>
        <summary>Histórico do caixa</summary>
        <label>Turno<select value={chosen} onChange={e=>setChosen(e.target.value)}>
          <option value="">Caixa atual</option>{turns.map(row=><option key={row.id} value={row.id}>{localTime(row.aberto_em)} · {row.fechado_em?'Fechado':'Aberto'}</option>)}
        </select></label>
        {turn&&!detailsReady&&<Skeleton label="Carregando movimentações…"/>}
        {turn&&detailsReady&&<ul className="cash-entries">
          {!payments.length&&!moves.length&&<li className="cash-empty">Nenhuma movimentação registrada neste turno.</li>}
          {payments.map(item=><li key={item.id}><span>{localTime(item.criado_em)} · <PaymentLabel method={item.forma}/>{item.estornado_em?' · Estornado':''}</span><strong>{currency(item.valor)}</strong></li>)}
          {moves.map(item=><li key={item.id}><span>{localTime(item.criado_em)} · {item.tipo==='SANGRIA'?'Sangria':'Suprimento'} · {item.motivo}</span><strong>{currency(item.valor)}</strong></li>)}
        </ul>}
      </details></section>}
    </div>}
    {action&&<BottomSheet title={actionTitles[action]} onClose={()=>{if(!busy)setAction(undefined);}}>
      <form ref={focusForm} className="sheet-form" key={action} onSubmit={submit}>
        {error&&<p role="alert" className="notice">{error}</p>}
        {action==='FECHAR'&&!pendingTables&&(error
          ? <button type="button" className="ghost" onClick={()=>{setError('');void loadPendingTables().catch(e=>setError(errorMessage(e)));}}>Consultar mesas novamente</button>
          : <p role="status">Consultando mesas pendentes…</p>)}
        {action==='FECHAR'&&needsHandoff&&<>
          <div className="notice"><strong>Comandas abertas</strong>
            <ul>{pendingTables?.map(table=><li key={table.comanda_id}>{table.mesa}{table.em_producao?' · Produção ou entrega pendente':''}</li>)}</ul>
            <p>{canAuthorizeHandoff?'Registre a passagem para fechar este turno e abrir o próximo na mesma operação.':'Peça ao gerente ou proprietário para registrar a passagem de turno.'}</p>
          </div>
          {canAuthorizeHandoff&&<>
            <label>Motivo da passagem<input name="motivo" minLength={5} maxLength={240} required/></label>
            <label>Fundo do próximo turno<input name="fundo" type="number" inputMode="decimal" min="0" step=".01" required/></label>
          </>}
        </>}
        {action==='FECHAR'&&<p>Dinheiro esperado na gaveta <strong>{currency(expected)}</strong>. Conte o dinheiro e digite o valor encontrado.</p>}
        <label>{action==='FECHAR'?'Dinheiro contado no caixa':action==='ABRIR'?'Fundo de abertura em reais':'Valor em reais'}
          <input name="valor" type="number" inputMode="decimal" min={action==='ABRIR'||action==='FECHAR'?0:.01} step=".01" defaultValue={action==='ABRIR'?0:undefined} required/>
        </label>
        {(action==='SANGRIA'||action==='SUPRIMENTO')&&<label>Motivo<input name="motivo" minLength={2} maxLength={240} required/></label>}
        <div className="operation-actions"><button disabled={busy||(action==='FECHAR'&&!canClose)}><TextState text={busy?'Registrando…':action==='FECHAR'&&needsHandoff&&canAuthorizeHandoff?'Registrar passagem e abrir próximo turno':actionTitles[action]}/></button><button type="button" className="ghost" disabled={busy} onClick={()=>setAction(undefined)}>Cancelar</button></div>
      </form>
    </BottomSheet>}
  </div>;
}
