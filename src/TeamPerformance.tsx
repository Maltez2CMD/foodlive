import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cashMethods, PaymentLabel } from './Comandas';
import { dayAtRestaurant, saleMoney } from './DailySales';
import { Icon, Skeleton } from './Design';
import { watchChanges } from './realtime';

type Method = keyof typeof cashMethods;
type Totals = { comandas: number; total: number };
type Result = Totals & { garcom_id: string | null; nome: string | null; formas: Partial<Record<Method, Totals>> };
const methods = Object.keys(cashMethods) as Method[];

export function TeamPerformance({ db, rid, timezone }: { db: SupabaseClient; rid: string; timezone: string }) {
  const today = dayAtRestaurant(timezone);
  const [start, setStart] = useState(today.slice(0, 8) + '01');
  const [end, setEnd] = useState(today);
  const [method, setMethod] = useState<Method | ''>('');
  const [report, setReport] = useState<{ period: string; rows: Result[] }>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const period = start + '/' + end;
  const valid = !!(start && end && end >= start && (Date.parse(end) - Date.parse(start)) / 86400000 <= 365);

  useEffect(() => {
    setError('');
    if (!valid) return;
    let current = true;
    const stop = watchChanges(db, rid, ['pagamentos_comanda', 'atendimentos'], async () => {
      const { data, error } = await db.rpc('desempenho_equipe', { p_restaurante: rid, p_inicio: start, p_fim: end });
      if (error) throw error;
      if (current) {
        setReport({ period, rows: data ?? [] });
        setError('');
      }
    }, () => setError('Não foi possível consultar o desempenho da equipe.'), true);
    return () => { current = false; stop(); };
  }, [db, rid, start, end, period, valid, retry]);

  const rows = report?.period === period ? report.rows : undefined;
  const selected = (rows ?? []).flatMap(row => {
    const amounts = method ? row.formas[method] : row;
    return amounts ? [{ id: row.garcom_id, name: row.nome, count: Number(amounts.comandas), total: Number(amounts.total) }] : [];
  });
  const ranked = selected.filter(row => row.id).sort((a, b) => b.total - a.total);
  const unassigned = selected.find(row => !row.id);
  const received = selected.reduce((sum, row) => sum + row.total, 0);
  const checks = selected.reduce((sum, row) => sum + row.count, 0);

  return <div className="sales-page team-performance">
    <div className="page-title"><div><h1>Desempenho da equipe</h1><p>Recebimentos de comandas fechadas, pela data do pagamento e pelo garçom responsável.</p></div></div>
    <section className="sales-filters" aria-label="Período do relatório">
      <label>De<input type="date" value={start} max={end || today} onChange={event => setStart(event.target.value)}/></label>
      <label>Até<input type="date" value={end} min={start} max={today} onChange={event => setEnd(event.target.value)}/></label>
    </section>
    <div className="team-payment-filters" role="group" aria-label="Filtrar por forma de pagamento">
      <button type="button" className="ghost" aria-pressed={!method} onClick={() => setMethod('')}>Todos</button>
      {methods.map(value => <button type="button" key={value} className="ghost" aria-pressed={method === value} onClick={() => setMethod(value)}><PaymentLabel method={value}/></button>)}
    </div>
    {!valid && <p role="alert" className="notice">Selecione um período válido de até 366 dias.</p>}
    {valid && error && <p role="alert" className="notice">{error} <button type="button" className="ghost" onClick={() => setRetry(value => value + 1)}>Tentar novamente</button></p>}
    {valid && !rows && !error && <Skeleton label="Consultando recebimentos da equipe…"/>}
    {valid && rows && <>
      <dl className="kpi-grid sales-kpis">
        <div className="kpi"><dt><Icon name="chart"/>Recebido</dt><dd>{saleMoney.format(received)}</dd></div>
        <div className="kpi"><dt><Icon name="orders"/>Comandas</dt><dd>{checks}</dd></div>
        <div className="kpi"><dt><Icon name="people"/>Garçons com recebimentos</dt><dd>{ranked.length}</dd></div>
      </dl>
      <section className="report-card">
        <h2>Ranking de garçons</h2>
        {ranked.length ? <ul className="admin-records">{ranked.map(row => <li key={row.id}>
          <div><strong>{row.name ?? 'Garçom'}</strong><p>{row.count} {row.count === 1 ? 'comanda' : 'comandas'}</p></div>
          <strong>{saleMoney.format(row.total)}</strong>
        </li>)}</ul> : <p className="admin-empty">Nenhum recebimento atribuído a garçons neste filtro.</p>}
        {unassigned && <div className="team-unassigned"><div><strong>Sem garçom responsável</strong><p>{unassigned.count} {unassigned.count === 1 ? 'comanda' : 'comandas'}</p></div><strong>{saleMoney.format(unassigned.total)}</strong></div>}
      </section>
    </>}
  </div>;
}
