import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Skeleton } from './Design';
import { errorMessage } from './Comandas';
import { ThermalReceipt } from './ThermalReceipt';

const states = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
type FiscalSetup = { uf: string; emissor: string };

export function FiscalSettings({ db, restaurantId }: { db: SupabaseClient; restaurantId: string }) {
  const [setup, setSetup] = useState<FiscalSetup>();
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let current = true;
    setSetup(undefined);setError('');setSaved(false);
    void db.from('configuracoes_fiscais').select('uf,emissor').eq('restaurante_id', restaurantId).maybeSingle().then(({data,error:loadError}) => {
      if (!current) return;
      if (loadError) setError(errorMessage(loadError));
      else setSetup(data??{ uf:'', emissor:'' });
    });
    return () => { current = false; };
  }, [db,restaurantId,retry]);

  return <section aria-labelledby="fiscal-title" className="report-card">
    <h2 id="fiscal-title">Nota fiscal e impressão</h2>
    <p>Registre o estado do estabelecimento e o nome do emissor que pretende usar. A emissão de NFC-e ainda depende da integração com o emissor.</p>
    {!setup&&!error&&<Skeleton label="Carregando configuração fiscal…"/>}
    {error&&<p className="notice" role="alert">{error} {!setup&&<button type="button" className="ghost" onClick={()=>setRetry(value=>value+1)}>Tentar novamente</button>}</p>}
    {setup&&<form onSubmit={event=>{
      event.preventDefault();
      if(busy)return;
      const input=new FormData(event.currentTarget);
      const config={uf:String(input.get('uf')??''),emissor:String(input.get('emissor')??'').trim()};
      setBusy(true);setError('');setSaved(false);
      void (async()=>{
        try {
          const {error:saveError}=await db.from('configuracoes_fiscais').upsert({restaurante_id:restaurantId,...config},{onConflict:'restaurante_id'}).select('uf,emissor').single();
          if(saveError)throw saveError;
          setSaved(true);
        } catch(cause) { setError(errorMessage(cause)); }
        finally { setBusy(false); }
      })();
    }} onChange={()=>setSaved(false)}>
      <label>UF do estabelecimento<select name="uf" defaultValue={setup.uf} required disabled={busy}><option value="">Selecione a UF</option>{states.map(uf=><option key={uf}>{uf}</option>)}</select></label>
      <label>Nome do emissor fiscal<input name="emissor" defaultValue={setup.emissor} maxLength={80} disabled={busy}/></label>
      <button disabled={busy}>{busy?'Salvando…':'Salvar configuração'}</button>
      {saved&&<p role="status">Configuração salva.</p>}
    </form>}
    <p>A largura da bobina fica salva para este restaurante neste navegador. Escolha uma impressora instalada na janela de impressão.</p>
    <ThermalReceipt restaurantId={restaurantId}><div className="thermal-receipt-header"><h3>Teste de impressão térmica</h3><p>DOCUMENTO NÃO FISCAL</p></div></ThermalReceipt>
  </section>;
}
