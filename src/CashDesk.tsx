import { useEffect,useRef,useState } from 'react';
import type { FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { call, cashMethods, currency, errorMessage, localTime, newOperationId } from './Comandas';
import { Skeleton } from './Design';
import { watchChanges } from './realtime';

type Turn={id:string;abertura:number;aberto_em:string;fechado_em:string|null;valor_contado:number|null};
type Payment={id:string;valor:number;forma:keyof typeof cashMethods;criado_em:string;estornado_em:string|null};
type Move={id:string;tipo:string;valor:number;motivo:string;criado_em:string};
export function CashDesk({db,rid,onTables}:{db:SupabaseClient;rid:string;onTables:(mesa?:string)=>void}){
  const [queue,setQueue]=useState<{mesa_id:string;mesa:string;motivo:string;detalhe:string;desde:string}[]>();
  const [turns,setTurns]=useState<Turn[]>();
  const [chosen,setChosen]=useState('');
  const [payments,setPayments]=useState<Payment[]>([]);
  const [moves,setMoves]=useState<Move[]>([]);
  const [action,setAction]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const signature=useRef('');
  const key=useRef('');
  const loading=useRef(0);
  const active=turns?.find(turn=>!turn.fechado_em);
  const turn=turns?.find(row=>row.id===(chosen||active?.id));

  async function load(isCurrent=()=>true){
    const {data,error}=await db.from('caixas').select('*').eq('restaurante_id',rid).order('aberto_em',{ascending:false}).limit(60);
    if(error)throw error;
    const queueResult=await db.rpc('fila_do_caixa');if(queueResult.error)throw queueResult.error;
    if(isCurrent()){setTurns(data??[]);setQueue(queueResult.data??[]);}
  }
  useEffect(()=>{
    let current=true;
    const stop=watchChanges(db,rid,['caixas','atendimentos','mesas','pedido_itens'],()=>load(()=>current),e=>setError(errorMessage(e)));
    return ()=>{current=false;stop();};
  },[rid,db]);
  useEffect(()=>{
    const run=++loading.current;
    setPayments([]);setMoves([]);
    if(!turn)return;
    const refresh=async()=>{
      const [p,m]=await Promise.all([
        db.from('pagamentos_comanda').select('*').eq('restaurante_id',rid).eq('caixa_id',turn.id).order('criado_em',{ascending:false}),
        db.from('movimentos_caixa').select('*').eq('restaurante_id',rid).eq('caixa_id',turn.id).order('criado_em',{ascending:false}),
      ]);
      if(run!==loading.current)return;
      if(p.error||m.error){setError(errorMessage(p.error??m.error));return;}
      setPayments(p.data??[]);setMoves(m.data??[]);
    };
    const stop=watchChanges(db,rid,['pagamentos_comanda','movimentos_caixa'],refresh,e=>setError(errorMessage(e)));
    return ()=>{stop();loading.current++;};
  },[turn?.id,rid,db]);
  const received=payments.filter(p=>!p.estornado_em);
  const expected=Number(turn?.abertura??0)+received.filter(p=>p.forma==='DINHEIRO').reduce((sum,p)=>sum+Number(p.valor),0)
    +moves.reduce((sum,m)=>sum+(m.tipo==='SANGRIA'?-1:1)*Number(m.valor),0);
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(busy)return;
    const data=new FormData(event.currentTarget);
    const valor=Number(data.get('valor')), motivo=String(data.get('motivo')??'').trim();
    const request=JSON.stringify([action,valor,motivo,turn?.id]);
    if(signature.current!==request){key.current=newOperationId();signature.current=request;}
    const id=action==='FECHAR'?active?.id:key.current;
    if(!id)return;
    setBusy(true);setError('');setMessage('');
    void call(db,'operar_caixa',{p_id:id,p_acao:action,p_dados:{valor,motivo}})
      .then(async()=>{
        setMessage(action==='FECHAR'?'Caixa fechado.':action==='ABRIR'?'Caixa aberto.':'Movimento registrado.');
        signature.current='';setAction('');
        if(action==='FECHAR')setChosen(id);
        await load();
        if(action==='SANGRIA'||action==='SUPRIMENTO'){
          const result=await db.from('movimentos_caixa').select('*').eq('restaurante_id',rid).eq('caixa_id',active?.id??'').order('criado_em',{ascending:false});
          if(result.error)throw result.error;
          setMoves(result.data??[]);
        }
      }).catch(e=>setError(errorMessage(e))).finally(()=>setBusy(false));
  }

  return <div className="cash-module">
    <div className="page-title"><div><h1>Caixa</h1><p>Registre a abertura, os movimentos e o fechamento do turno.</p></div>
      <div className="operation-actions"><button className="ghost" onClick={()=>onTables()}>Contas das mesas</button>
        {!active&&<button onClick={()=>{setChosen('');setAction('ABRIR');}}>Abrir caixa</button>}
      </div>
    </div>
    {error&&<p role="alert" className="notice">{error}</p>}{message&&<p role="status" className="access-success">{message}</p>}
    {!turns&&!error&&<Skeleton label="Carregando caixa…"/>}
    {queue&&<section><h2>Pedidos prontos e contas para fechar</h2>{queue.length?<ul className="admin-records">{queue.map((x,n)=><li key={x.mesa_id+n}><div><strong>{x.mesa} · {x.motivo}</strong><p>{x.detalhe}</p></div><button className="ghost" onClick={()=>onTables(x.mesa_id)}>Abrir comanda</button></li>)}</ul>:<p>Nenhum pedido pronto ou conta solicitada.</p>}</section>}
    {turns&&<section>
      <div className="panel-heading"><h2>{turn?.fechado_em?'Caixa encerrado':turn?'Caixa aberto':'Nenhum caixa aberto'}</h2>
        {!!turns.length&&<label>Turno<select value={chosen} onChange={e=>{setChosen(e.target.value);setAction('');}}><option value="">Caixa atual</option>{turns.map(row=><option key={row.id} value={row.id}>{localTime(row.aberto_em)}{row.fechado_em?' · Fechado':' · Aberto'}</option>)}</select></label>}
      </div>
      {turn&&<>
        <dl className="kpi-grid table-kpis">
          {([['Abertura',turn.abertura],['Recebimentos',received.reduce((sum,p)=>sum+Number(p.valor),0)],['Dinheiro esperado',expected],
            ...(turn.valor_contado===null?[]:[['Dinheiro contado',turn.valor_contado]])] as [string,number][]).map(([label,value])=><div className="kpi" key={label}><dt>{label}</dt><dd>{currency(value)}</dd></div>)}
        </dl>
        {!turn.fechado_em&&<div className="operation-actions">
          <button className="ghost" onClick={()=>setAction('SUPRIMENTO')}>Suprimento</button><button className="ghost" onClick={()=>setAction('SANGRIA')}>Sangria</button>
          <button className="ghost" onClick={()=>setAction('FECHAR')}>Fechar caixa</button>
        </div>}
      </>}
      {action&&<form className="sheet-form" key={action} onSubmit={submit}>
        <h3>{({ABRIR:'Abertura',FECHAR:'Fechamento',SANGRIA:'Sangria',SUPRIMENTO:'Suprimento'} as Record<string,string>)[action]}</h3>
        <label>{action==='FECHAR'?'Dinheiro contado no caixa':'Valor em reais'}<input name="valor" type="number" autoFocus min={['ABRIR','FECHAR'].includes(action)?0:.01} step=".01" defaultValue={action==='ABRIR'?0:action==='FECHAR'?expected.toFixed(2):undefined} required/></label>
        {['SANGRIA','SUPRIMENTO'].includes(action)&&<label>Motivo<input name="motivo" minLength={2} maxLength={240} required/></label>}
        <div className="operation-actions"><button disabled={busy}>{busy?'Registrando…':'Confirmar'}</button><button type="button" className="ghost" disabled={busy} onClick={()=>setAction('')}>Cancelar</button></div>
      </form>}
    </section>}
    {turn&&<section><h2>Histórico do turno</h2>
      {!payments.length&&!moves.length&&<p className="admin-empty">Nenhuma movimentação registrada neste turno.</p>}
      {payments.map(item=><article key={item.id}><span>{localTime(item.criado_em)} · {cashMethods[item.forma]}{item.estornado_em?' · Estornado':''}</span><strong>{currency(item.valor)}</strong></article>)}
      {moves.map(item=><article key={item.id}><span>{localTime(item.criado_em)} · {item.tipo==='SANGRIA'?'Sangria':'Suprimento'} · {item.motivo}</span><strong>{currency(item.valor)}</strong></article>)}
    </section>}
  </div>;
}
