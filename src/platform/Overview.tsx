import {useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {Skeleton} from '../Design';
import {money,date,dt,Notice,Metrics,useRpc} from './shared';
type Summary={restaurantes:number;ativos:number;suspensos:number;mensalidade_contratada:number;recebido_mes:number;pendente:number;proximos_vencimentos:{id:string;restaurante:string;vencimento:string;saldo:number}[];atividades:{id:number;tabela:string;acao:string;criado_em:string}[]};
export function PlatformOverview({db}:{db:SupabaseClient}){
  const [month,setMonth]=useState(new Date().toISOString().slice(0,7));
  const [status,setStatus]=useState('');
  const {data,error,loading}=useRpc<Summary>(db,'plataforma_resumo',{p_mes:month+'-01',p_ativo:status?status==='ativo':null});
  if(loading)return <Skeleton label="Carregando indicadores da plataforma…"/>;
  return <section className="admin-suite platform-overview"><div className="admin-title"><div><h1>Visão geral</h1><p>Indicadores administrativos e financeiros do FoodLive.</p></div></div>
    <div className="admin-filters"><label>Competência<input type="month" value={month} onChange={e=>{if(e.target.value)setMonth(e.target.value);}}/></label><label>Acesso atual<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">Todos</option><option value="ativo">Ativo</option><option value="suspenso">Suspenso</option></select></label></div>
    {error&&<Notice>{error}</Notice>}{data&&<>
      <Metrics items={[
        ['Restaurantes',data.restaurantes],['Ativos',data.ativos],['Suspensos',data.suspensos],
        ['Receita mensal contratada',money(data.mensalidade_contratada)],['Mensalidades recebidas',money(data.recebido_mes)],['Mensalidades pendentes',money(data.pendente)],
      ]}/>
      <div className="platform-chart-grid"><section><h2>Próximos vencimentos</h2>{data.proximos_vencimentos.length?<div className="sales-table-wrap" role="region" tabIndex={0} aria-label="Próximos vencimentos"><table className="sales-table"><thead><tr><th>Restaurante</th><th>Vencimento</th><th>Saldo</th></tr></thead><tbody>{data.proximos_vencimentos.map(x=><tr key={x.id}><td>{x.restaurante}</td><td>{date(x.vencimento)}</td><td>{money(x.saldo)}</td></tr>)}</tbody></table></div>:<p className="admin-empty">Nenhum vencimento nos próximos 30 dias.</p>}</section>
        <section><h2>Atividade recente</h2>{data.atividades.length?<ul className="admin-records">{data.atividades.slice(0,10).map(x=><li key={x.id}><div><strong>{x.acao}</strong><p>{x.tabela}</p></div><time>{dt(x.criado_em)}</time></li>)}</ul>:<p className="admin-empty">Sem atividades registradas.</p>}</section></div>
    </>}</section>;
}
