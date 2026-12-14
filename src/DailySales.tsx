import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Icon, Skeleton } from './Design';
import { watchChanges } from './realtime';
import { cashMethods } from './Comandas';

export type DailySale={dia:string;pedidos:number;unidades:number;total:number};
type FinanceSummary={ticket_medio:number|null;formas:{forma:keyof typeof cashMethods;total:number}[]};
export const saleMoney=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
export const calendarDate=(date:string)=>new Intl.DateTimeFormat('pt-BR',{dateStyle:'medium',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));
export function dayAtRestaurant(timeZone:string){
  const fields=(zone:string)=>new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  let date;
  try{date=fields(timeZone);}catch{date=fields('America/Sao_Paulo');}
  return ['year','month','day'].map(type=>date.find(part=>part.type===type)?.value).join('-');
}
export async function querySales(db:SupabaseClient,rid:string,start:string,end:string){
  const {data,error}=await db.rpc('resumo_vendas_diarias',{p_restaurante:rid,p_inicio:start,p_fim:end});
  if(error)throw new Error(error.code==='PGRST202'?'Aplique a migração de registro diário no Supabase para consultar as vendas.':error.message);
  return (data??[]) as DailySale[];
}

export function DailySales({db,rid,timezone}:{db:SupabaseClient;rid:string;timezone:string}){
  const today=dayAtRestaurant(timezone);
  const [start,setStart]=useState(today.slice(0,8)+'01');
  const [end,setEnd]=useState(today);
  const [report,setReport]=useState<{start:string;end:string;rows:DailySale[];payments?:{dia:string;total:number}[];finance?:FinanceSummary}>();
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(true);
  const [retry,setRetry]=useState(0);
  const periodValid=start&&end&&end>=start&&(Date.parse(end)-Date.parse(start))/86400000<=365;
  useEffect(()=>{
    if(!periodValid)return;
    let current=true;
    setLoading(true);setError('');
    const args={p_restaurante:rid,p_inicio:start,p_fim:end};
    const refresh=()=>Promise.all([querySales(db,rid,start,end),db.rpc('resumo_recebimentos',args),db.rpc('resumo_financeiro_restaurante',args)]).then(([rows,paid,finance])=>{
      if(current){setReport({start,end,rows,payments:paid.error?undefined:paid.data??[],finance:finance.error?undefined:finance.data??undefined});setError('');}
    }).finally(()=>{if(current)setLoading(false);});
    const stop=watchChanges(db,rid,['vendas_itens','pagamentos_comanda','atendimentos'],refresh,()=>setError('Não foi possível atualizar o relatório.'));
    return ()=>{current=false;stop();};
  },[db,rid,start,end,periodValid,retry]);
  const rows=report?.start===start&&report.end===end?report.rows:undefined;
  const total=rows?.reduce((sum,row)=>sum+Number(row.total),0)??0;
  const daysWithSales=rows?.filter(row=>Number(row.unidades)>0).length??0;
  const payments=report?.start===start&&report?.end===end?report?.payments:undefined;
  const finance=report?.start===start&&report?.end===end?report?.finance:undefined;
  return <div className="sales-page">
    <div className="page-title"><div><h1>Vendas diárias</h1><p>Histórico de consumo lançado e pagamentos recebidos, pelo dia do restaurante.</p></div></div>
    <section className="sales-filters" aria-label="Período do relatório">
      <label>De<input type="date" value={start} max={end||today} onChange={e=>setStart(e.target.value)}/></label>
      <label>Até<input type="date" value={end} min={start} max={today} onChange={e=>setEnd(e.target.value)}/></label>
    </section>
    {!periodValid?<p role="alert" className="notice">Selecione datas válidas em um intervalo de até 366 dias.</p>:<>
      {error&&<p role="alert" className="notice">{error} <button type="button" className="ghost" onClick={()=>setRetry(retry+1)}>Tentar novamente</button></p>}
      {loading&&!rows?<Skeleton label="Consultando o registro de vendas…"/>:rows&&<>
        <dl className="kpi-grid sales-kpis">
          <div className="kpi"><dt><Icon name="chart"/>Consumo no período</dt><dd>{saleMoney.format(total)}</dd></div>
          <div className="kpi"><dt><Icon name="tables"/>Dias com vendas</dt><dd>{daysWithSales}</dd></div>
          <div className='kpi'><dt><Icon name='chart'/>Recebido no período</dt><dd>{payments?saleMoney.format(payments.reduce((sum,row)=>sum+Number(row.total),0)):'—'}</dd></div>
          <div className="kpi"><dt><Icon name="orders"/>Ticket médio das comandas fechadas</dt><dd>{finance?.ticket_medio!=null?saleMoney.format(finance.ticket_medio):'—'}</dd></div>
        </dl>
        {finance?.formas.length?<section className="report-card"><h2>Formas de pagamento</h2><dl className="kpi-grid">{finance.formas.map(row=><div className="kpi" key={row.forma}><dt>{cashMethods[row.forma]}</dt><dd>{saleMoney.format(row.total)}</dd></div>)}</dl></section>:null}
        <section className="report-card">
          <div className="panel-heading"><h2>Registro por dia</h2></div>
          {daysWithSales===0&&<p className="admin-empty">Nenhuma venda registrada no período.</p>}
          <div className="sales-table-wrap" role="region" tabIndex={0} aria-label="Vendas por dia"><table className="sales-table">
            <thead><tr><th scope="col">Dia</th><th scope="col">Pedidos com entregas</th><th scope="col">Unidades</th><th scope="col">Consumo lançado</th><th scope="col">Recebido</th></tr></thead>
            <tbody>{[...rows].reverse().map(row=><tr key={row.dia}>
              <th scope="row"><time dateTime={row.dia}>{calendarDate(row.dia)}</time>{row.dia===today&&<span className="order-tag">Em andamento</span>}</th>
              <td data-label="Pedidos com entregas">{row.pedidos}</td><td data-label="Unidades">{row.unidades}</td><td data-label="Consumo lançado"><strong>{saleMoney.format(row.total)}</strong></td><td data-label="Recebido">{payments?saleMoney.format(payments.find(receipt=>receipt.dia===row.dia)?.total??0):'—'}</td>
            </tr>)}</tbody>
          </table></div>
          <p>O consumo usa os preços registrados no pedido. Os recebimentos são contabilizados na data de pagamento.</p>
        </section>
      </>}
    </>}
  </div>;
}

