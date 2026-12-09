import {useEffect,useState,useRef} from 'react';
import type {FormEvent,ReactNode} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Restaurant} from '../Management';
import {Skeleton} from '../Design';
import {money,date,dt,msg,Notice,Metrics,useRpc} from './shared';
type Summary={previsto_mes:number;restaurantes:number;ativos:number;suspensos:number;novos_mes:number;isentos:number;proprietarios:number;funcionarios:number;usuarios_ativos:number;mensalidade_contratada:number;recebido_mes:number;recebido_ano:number;pendente:number;vencido:number;inadimplentes:number;tendencia_restaurantes:{mes:string;total:number}[];tendencia_recebimentos:{mes:string;total:number}[];proximos_vencimentos:{id:string;restaurante:string;vencimento:string;saldo:number}[];atividades:{id:number;restaurante_id:string|null;usuario_id:string|null;tabela:string;acao:string;criado_em:string}[]};
export function PlatformOverview({db}:{db:SupabaseClient}){
  const [month,setMonth]=useState(new Date().toISOString().slice(0,7));
  const [status,setStatus]=useState('');
  const {data,error,loading}=useRpc<Summary>(db,'plataforma_resumo',{p_mes:month+'-01',p_ativo:status?status==='ativo':null});
  if(loading)return <Skeleton label="Carregando indicadores da plataforma…"/>;
  return <section className="admin-suite"><div className="admin-title"><div><h1>Visão geral</h1><p>Indicadores administrativos e financeiros do FoodLive.</p></div></div>
    <div className="admin-filters"><label>Competência<input type="month" value={month} onChange={e=>{if(e.target.value)setMonth(e.target.value);}}/></label><label>Acesso atual<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">Todos</option><option value="ativo">Ativo</option><option value="suspenso">Suspenso</option></select></label></div>
    {error&&<Notice>{error}</Notice>}{data&&<>
      <Metrics items={[
        ['Restaurantes',data.restaurantes],['Ativos',data.ativos],['Suspensos',data.suspensos],['Novos na competência',data.novos_mes],
        ['Isentos',data.isentos],['Proprietários',data.proprietarios],['Funcionários',data.funcionarios],['Usuários ativos',data.usuarios_ativos],
        ['Mensalidade contratada',money(data.mensalidade_contratada)],['Previsto na competência',money(data.previsto_mes)],['Recebido na competência',money(data.recebido_mes)],['Recebido no ano',money(data.recebido_ano)],
        ['Em aberto hoje',money(data.pendente)],['Vencido',money(data.vencido)],['Restaurantes inadimplentes',data.inadimplentes],
      ]}/>
      <div className="platform-chart-grid"><section><h2>Restaurantes cadastrados</h2><Trend rows={data.tendencia_restaurantes}/></section><section><h2>Recebimentos por mês</h2><Trend rows={data.tendencia_recebimentos} currency/></section></div>
      <div className="platform-chart-grid"><section><h2>Próximos vencimentos</h2>{data.proximos_vencimentos.length?<div className="sales-table-wrap"><table className="sales-table"><thead><tr><th>Restaurante</th><th>Vencimento</th><th>Saldo</th></tr></thead><tbody>{data.proximos_vencimentos.map(x=><tr key={x.id}><td>{x.restaurante}</td><td>{date(x.vencimento)}</td><td>{money(x.saldo)}</td></tr>)}</tbody></table></div>:<p className="admin-empty">Nenhum vencimento nos próximos 30 dias.</p>}</section>
        <section><h2>Atividade recente</h2>{data.atividades.length?<ul className="admin-records">{data.atividades.slice(0,10).map(x=><li key={x.id}><div><strong>{x.acao}</strong><p>{x.tabela} · {x.usuario_id??'Sistema'}</p></div><time>{dt(x.criado_em)}</time></li>)}</ul>:<p className="admin-empty">Sem atividades registradas.</p>}</section></div>
    </>}</section>;
}
function Trend({rows,currency=false}:{rows:{mes:string;total:number}[];currency?:boolean}){
  const max=Math.max(1,...rows.map(x=>Number(x.total)));
  return <div className="platform-trend">{rows.map(x=><div key={x.mes} className="platform-trend-row"><time>{new Date(x.mes+'T12:00:00').toLocaleDateString('pt-BR',{month:'short',year:'2-digit'})}</time><span className="platform-trend-track"><i style={{width:`${Math.max(Number(x.total)>0?2:0,Number(x.total)/max*100)}%`}}/></span><strong>{currency?money(x.total):x.total}</strong></div>)}</div>;
}

