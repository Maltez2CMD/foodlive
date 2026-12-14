import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Icon, Skeleton } from './Design';
import type { IconName } from './Design';
import { calendarDate, dayAtRestaurant, querySales, saleMoney } from './DailySales';
import { watchChanges } from './realtime';

type Table={id:string;nome:string;comanda:string|null;pagamento_solicitado_em:string|null;atendente:string|null};
type Summary={sales:number;tables:Table[]};

export function Dashboard({db,rid,timezone,onTable}:{db:SupabaseClient;rid:string;timezone:string;onTable:(id:string)=>void}){
  const [summary,setSummary]=useState<Summary>();
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  const today=dayAtRestaurant(timezone);
  useEffect(()=>{
    let current=true;
    const refresh=async()=>{
      const [sales,tables]=await Promise.all([querySales(db,rid,today,today),db.rpc('planta_mesas',{p_restaurante:rid})]);
      if(tables.error)throw tables.error;
      if(current){setSummary({sales:Number(sales[0]?.total??0),tables:(tables.data??[]) as Table[]});setError(false);}
    };
    const stop=watchChanges(db,rid,['vendas_itens','mesas','atendimentos'],refresh,()=>{if(current)setError(true);});
    return ()=>{current=false;stop();};
  },[db,rid,today,retry]);
  const occupied=summary?.tables.filter(row=>row.comanda)??[];
  const pending=occupied.filter(row=>row.pagamento_solicitado_em);
  const cards:Array<[string,string|number,IconName]>=[
    ['Vendas de hoje',saleMoney.format(summary?.sales??0),'chart'],
    ['Mesas ocupadas',occupied.length,'tables'],
    ['Comandas abertas',occupied.length-pending.length,'orders'],
    ['Aguardando pagamento',pending.length,'clock'],
  ];
  return <div className="executive-dashboard">
    <div className="page-title"><h1>Visão geral</h1><time dateTime={today}>{calendarDate(today)}</time></div>
    {error&&<p className="notice" role="alert">Não foi possível atualizar a visão geral. <button className="ghost" onClick={()=>setRetry(value=>value+1)}>Tentar novamente</button></p>}
    {!summary&&!error&&<Skeleton label="Carregando indicadores"/>}
    {summary&&<>
      <dl className="kpi-grid">{cards.map(([label,value,icon])=><div className="kpi" key={label}><dt><Icon name={icon} size={16}/>{label}</dt><dd>{value}</dd></div>)}</dl>
      {pending.length>0&&<p className="notice">{pending.length===1?'Uma comanda aguarda pagamento.':pending.length+' comandas aguardam pagamento.'}</p>}
      <section className="report-card"><div className="occupancy">
          <h2>Atendimentos em andamento</h2>
          {summary.tables.length>0&&<div>
            <span>{occupied.length} de {summary.tables.length} mesas ocupadas</span>
            <progress aria-label="Ocupação do salão" value={occupied.length} max={summary.tables.length}/>
          </div>}
        </div>
        {!occupied.length&&<p className="admin-empty">Nenhuma mesa em atendimento.</p>}
        <ul className="admin-records">{[...pending,...occupied.filter(row=>!row.pagamento_solicitado_em)].map(row=><li key={row.id}>
          <div><strong>{row.nome}</strong><p>{row.atendente??'Sem responsável'}</p></div>
          <span className="service-state" data-pending={!!row.pagamento_solicitado_em}>{row.pagamento_solicitado_em?'Aguardando pagamento':'Em atendimento'}</span>
          <button className="ghost" onClick={()=>onTable(row.id)}>Abrir comanda</button>
        </li>)}</ul>
      </section>
    </>}
  </div>;
}
