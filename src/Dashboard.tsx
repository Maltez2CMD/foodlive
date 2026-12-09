import { dayAtRestaurant, querySales, type DailySale } from './DailySales';
import {useEffect,useState} from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Icon, Skeleton } from './Design';
import type { IconName } from './Design';
import { watchChanges } from './realtime';

type Item={nome:string;quantidade:number;preco:number;status:string;criado_em:string;pedido_item_adicionais:{preco:number}[];movimentacoes_itens:{novo:string;criado_em:string}[]};
type Order={id:string;criado_em:string;pedido_itens:Item[];atendimentos:{mesas:{nome:string}|null}|null};
type Summary={orders:Order[];occupied:number;running:number};
const currency=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const count=new Intl.NumberFormat('pt-BR');
const excluded=new Set(['CANCELADO','RECUSADO']);
function total(order:Order,deliveredOnly=false){
  return order.pedido_itens.reduce((sum,item)=>excluded.has(item.status)||(deliveredOnly&&item.status!=='ENTREGUE')
    ?sum:sum+item.quantidade*(Number(item.preco)+item.pedido_item_adicionais.reduce((extra,add)=>extra+Number(add.preco),0)),0);
}
const dayKey=(date:Date,timeZone:string)=>new Intl.DateTimeFormat('fr-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone}).format(date);
const prior=(key:string,days:number)=>new Date(Date.parse(key+'T12:00:00Z')-days*86400000).toISOString().slice(0,10);
function groupValue(order:Order){
  const active=order.pedido_itens.filter(item=>!excluded.has(item.status));
  if(!active.length)return 'Cancelado ou recusado';
  if(active.every(item=>item.status==='ENTREGUE'))return 'Entregue';
  if(active.some(item=>item.status==='PREPARANDO'))return 'Em preparo';
  if(active.every(item=>['PRONTO','ENTREGUE'].includes(item.status)))return 'Pronto';
  return 'Recebido';
}

export function Dashboard({db,rid,timezone,onNavigate}:{db:SupabaseClient;rid:string;timezone:string;onNavigate:(id:string)=>void}){
  const [summary,setSummary]=useState<Summary>();
  const [days,setDays]=useState(7);
  const [error,setError]=useState('');
  const [retry,setRetry]=useState(0);
  const [point,setPoint]=useState<string>();
  const [salesRows,setSalesRows]=useState<DailySale[]>();
  const [salesError,setSalesError]=useState(false);
  const [payments,setPayments]=useState<{dia:string;total:number}[]>();
  const [tables,setTables]=useState<{ativo:boolean;comanda:string|null;total:number|null;pago:number|null;pagamento_solicitado_em:string|null}[]>();
  useEffect(()=>{
    let current=true;
    async function refresh(){
      const start=new Date(Date.now()-64*86400000).toISOString();
      const result=await Promise.all([
        db.from('atendimentos').select('id',{count:'exact',head:true}).eq('restaurante_id',rid).is('encerrado_em',null),
        db.from('pedidos_status').select('id',{count:'exact',head:true}).eq('restaurante_id',rid).in('status',['NOVO','PREPARANDO','PRONTO']),
      ]);
      const problem=result.find(response=>response.error)?.error;
      if(problem)throw problem;
      const orders:Order[]=[];
      for(let from=0;current;from+=200){
        const page=await db.from('pedidos').select('id,criado_em,atendimentos(mesas(nome)),pedido_itens(nome,quantidade,preco,status,criado_em,pedido_item_adicionais(preco),movimentacoes_itens(novo,criado_em))')
          .eq('restaurante_id',rid).gte('criado_em',start).order('criado_em',{ascending:false}).order('id').range(from,from+199);
        if(page.error)throw page.error;
        orders.push(...page.data as unknown as Order[]);
        if(page.data.length<200)break;
      }
      if(current){setSummary({orders,occupied:result[0].count??0,running:result[1].count??0});setError('');}
    }
    const stop=watchChanges(db,rid,['atendimentos','pedidos','pedido_itens'],refresh,reason=>{
      setError(reason instanceof Error?reason.message:String(reason));
    });
    return ()=>{current=false;stop();};
  },[db,rid,retry]);

  const date=new Date();
  let tz=timezone||'America/Sao_Paulo';
  try{dayKey(date,tz);}catch{tz='America/Sao_Paulo';}
  const today=dayAtRestaurant(tz);
  useEffect(()=>{
    let current=true;
    setSalesRows(undefined);setSalesError(false);
    const read=()=>querySales(db,rid,prior(today,60),today).then(rows=>{
      if(current){setSalesRows(rows);setSalesError(false);}
    }).catch(()=>{if(current)setSalesError(true);});
    const refresh=async()=>{
      await Promise.all([
        read(),
        db.rpc('resumo_recebimentos',{p_restaurante:rid,p_inicio:today.slice(0,8)+'01',p_fim:today}).then(({data,error})=>{if(current&&!error)setPayments(data??[]);}),
        db.rpc('planta_mesas',{p_restaurante:rid}).then(({data,error})=>{if(current&&!error)setTables(data??[]);}),
      ]);
    };
    const stop=watchChanges(db,rid,['vendas_itens','pagamentos_comanda','mesas','atendimentos','pedido_itens'],refresh,()=>setSalesError(true));
    return ()=>{current=false;stop();};
  },[db,rid,today,retry]);
  const first=prior(today,days-1);
  const all=(summary?.orders??[]).map(order=>({order,key:dayKey(new Date(order.criado_em),tz)}));
  const period=all.filter(entry=>entry.key>=first&&entry.key<=today);
  const previous=all.filter(entry=>entry.key>=prior(today,days*2-1)&&entry.key<first);
  const delivered=period.filter(({order})=>order.pedido_itens.some(item=>item.status==='ENTREGUE'));
  const deliveredValue=delivered.reduce((sum,{order})=>sum+total(order,true),0);
  const sales=salesRows?.filter(row=>row.dia>=first).reduce((sum,row)=>sum+Number(row.total),0);
  const priorSales=salesRows?.filter(row=>row.dia>=prior(today,days*2-1)&&row.dia<first).reduce((sum,row)=>sum+Number(row.total),0);
  const prep=period.flatMap(({order})=>order.pedido_itens.map(item=>{
    const ready=item.movimentacoes_itens.filter(ev=>ev.novo==='PRONTO').map(ev=>Date.parse(ev.criado_em));
    return ready.length?Math.max(0,(Math.min(...ready)-Date.parse(item.criado_em))/60000):null;
  })).filter((minutes):minutes is number=>minutes!==null);
  const daily=salesRows?.find(row=>row.dia===today)?.total;
  const monthly=salesRows?.filter(row=>row.dia.slice(0,7)===today.slice(0,7)).reduce((sum,row)=>sum+Number(row.total),0);
  const series=Array.from({length:days},(_,index)=>{
    const key=prior(today,days-index-1);
    const selected=salesRows?.find(row=>row.dia===key);
    return {key,quantity:Number(selected?.pedidos??0),value:Number(selected?.total??0)};
  });
  const selectedPoint=series.find(row=>row.key===point)??series.at(-1)!;
  const peak=Math.max(1,...series.map(row=>row.value));
  const products=new Map<string,number>();
  const hours=Array.from({length:24},()=>0);
  const hourFormat=new Intl.DateTimeFormat('pt-BR',{timeZone:tz,hour:'2-digit',hourCycle:'h23'});
  for(const {order} of period){
    hours[Number(hourFormat.format(new Date(order.criado_em)))]++;
    for(const item of order.pedido_itens)if(item.status==='ENTREGUE')products.set(item.nome,(products.get(item.nome)??0)+item.quantidade);
  }
  const top=[...products].sort((a,b)=>b[1]-a[1]).slice(0,5);
  const busiest=hours.reduce((highest,value,index)=>value>hours[highest]?index:highest,0);
  const paidToday=payments?.find(row=>row.dia===today)?.total??0;
  const paidMonth=payments?.reduce((sum,row)=>sum+Number(row.total),0)??0;
  const openTables=tables?.filter(row=>row.comanda);
  const activeTables=tables?.filter(row=>row.ativo).length??0;
  const trend=tables&&activeTables?Math.round((openTables?.filter(row=>row.ativo).length??0)*100/activeTables):null;
  const cards:Array<[string,string,IconName,string?]>=[
    ['Recebido hoje',payments?currency.format(paidToday):'—','chart','Pagamentos registrados'],
    ['Recebido no mês',payments?currency.format(paidMonth):'—','chart','Pagamentos registrados'],
    ['Consumo em comandas abertas',openTables?currency.format(openTables.reduce((sum,row)=>sum+Number(row.total),0)):'—','tables'],
    ['Saldo pendente',openTables?currency.format(openTables.reduce((sum,row)=>sum+Math.max(0,Number(row.total)-Number(row.pago)),0)):'—','orders'],
    ['Aguardando pagamento',openTables?count.format(openTables.filter(row=>row.pagamento_solicitado_em).length):'—','clock'],
    ['Taxa de ocupação',trend===null?'—':trend+'%','tables','Mesas ativas'],
    ['Consumo lançado hoje',daily===undefined?'—':currency.format(daily),'chart','Itens entregues'],
    ['Consumo lançado no mês',monthly===undefined?'—':currency.format(monthly),'chart','Itens entregues'],
    ['Pedidos no período',count.format(period.length),'orders',previous.length?count.format(previous.length)+' no período anterior':''],
    ['Ticket médio',delivered.length?currency.format(deliveredValue/delivered.length):'—','orders','Pedidos com itens entregues'],
    ['Mesas ocupadas',count.format(summary?.occupied??0),'tables','Agora'],
    ['Pedidos em andamento',count.format(summary?.running??0),'board','Agora'],
    ['Preparo médio',prep.length?Math.round(prep.reduce((a,b)=>a+b,0)/prep.length)+' min':'—','clock','Do envio até ficar pronto'],
    ['Horário de pico',period.length?String(busiest).padStart(2,'0')+'h':'—','clock',period.length?hours[busiest]+' pedidos':''],
  ];
  return <div className="executive-dashboard">
    <div className="page-title"><div><h1>Visão geral</h1><p>Acompanhe os pedidos e o ritmo da operação.</p></div><div className="operation-actions">
      <label className="range-label">Período<select value={days} onChange={e=>{setDays(Number(e.target.value));setPoint(undefined);}}><option value={7}>Últimos 7 dias</option><option value={30}>Últimos 30 dias</option></select></label>
      <button onClick={()=>onNavigate('orders')}><Icon name="orders"/>Abrir pedidos</button>
    </div></div>
    {error&&<p className="notice" role="alert">Não foi possível atualizar o painel. {error} <button className="ghost" onClick={()=>setRetry(retry+1)}>Tentar novamente</button></p>}
    {!summary?!error&&<Skeleton label="Carregando indicadores…"/>:<>
      <dl className="kpi-grid">{cards.map(([label,value,icon,detail])=><div className="kpi" key={label}><dt><Icon name={icon} size={16}/>{label}</dt><dd>{value}</dd>{detail&&<p>{detail}</p>}</div>)}</dl>
      <div className="report-grid">
        <section className="report-card">
          <div className="panel-heading"><h2>Consumo lançado por dia</h2><strong>{sales===undefined?'—':currency.format(sales)}</strong></div>
          {salesError?<p className='admin-empty'>Registro de vendas indisponível. Consulte Vendas diárias.</p>:!salesRows?<Skeleton label='Consultando vendas…'/>:!series.some(row=>row.quantity>0)?<p className='admin-empty'>Nenhum item entregue neste período.</p>:<>
            <p>Período anterior: {currency.format(priorSales??0)} em itens entregues.</p><p aria-live="polite">{selectedPoint.key.split('-').slice(1).reverse().join('/')} · {currency.format(selectedPoint.value)} · {selectedPoint.quantity} pedidos</p>
            <div className="chart-bars" aria-label="Vendas diárias de itens entregues">
              {series.map(row=><button key={row.key} type="button" title={row.key+' · '+currency.format(row.value)}
                aria-label={row.key+' · '+currency.format(row.value)} aria-pressed={row.key===selectedPoint.key}
                onFocus={()=>setPoint(row.key)} onClick={()=>setPoint(row.key)} onPointerEnter={()=>setPoint(row.key)}>
                <span style={{height:Math.max(2,row.value/peak*100)+'%'}}/>
              </button>)}
            </div>
            <div className="chart-axis"><span>{first.split('-').slice(1).reverse().join('/')}</span><span>{today.split('-').slice(1).reverse().join('/')}</span></div>
          </>}
        </section>
        <section className="report-card"><h2>Mais vendidos</h2>
          {!top.length?<p className="admin-empty">Os produtos aparecem após as primeiras entregas.</p>:<ol className="rank-list">
            {top.map(([name,quantity])=><li key={name}><span>{name}</span><strong>{quantity} un.</strong></li>)}
          </ol>}
        </section>
      </div>
      <section className="report-card"><div className="panel-heading"><h2>Pedidos recentes</h2><button className="ghost" onClick={()=>onNavigate('orders')}>Ver pedidos</button></div>
        {!period.length?<p className="admin-empty">Nenhum pedido no período selecionado.</p>:<ul className="admin-records">
          {period.slice(0,6).map(({order})=><li key={order.id}><div><strong>{order.atendimentos?.mesas?.nome??'Mesa'}</strong><p>#{order.id.slice(0,8)}</p></div><span className="order-tag">{groupValue(order)}</span><strong>{currency.format(total(order))}</strong></li>)}
        </ul>}
      </section>
    </>}
  </div>;
}



