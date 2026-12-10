import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import QRCode from 'qrcode';
import type { Restaurant } from './Management';
import { errorMessage } from './Comandas';
import './qr.css';

export function QrAdmin({db,restaurant}:{db:SupabaseClient;restaurant:Restaurant}) {
  const [tables,setTables]=useState<{id:string;nome:string;ativo:boolean;url:string;image:string|null}[]>();
  const [error,setError]=useState('');
  const [version,setVersion]=useState(0);
  const [saving,setSaving]=useState('');
  useEffect(()=>{
    let current=true;
    void (async()=>{
      const {data,error:failure}=await db.from('mesas').select('id,nome,ativo,qr_token,qr_vaga').eq('restaurante_id',restaurant.id).order('nome');
      if(failure)throw failure;
      const rows=await Promise.all((data??[]).filter(table=>table.ativo||table.qr_vaga!=null).map(async table=>{
        const url=new URL('/mesa/'+table.qr_token,location.origin).href;
        return {id:table.id,nome:table.nome,ativo:!!table.ativo,url,image:table.qr_vaga==null?null:await QRCode.toDataURL(url,{width:360,margin:4})};
      }));
      if(current)setTables(rows);
    })().catch(failure=>{if(current)setError(errorMessage(failure));});
    return ()=>{current=false;};
  },[db,restaurant.id,version]);
  const basic=restaurant.plano==='CARDAPIO_QR';
  const active=restaurant.funcionarios_ativos??0;
  const used=tables?.filter(table=>table.image).length??0;
  function change(id:string,activate:boolean){
    setSaving(id);setError('');
    void Promise.resolve(db.rpc('qr_configurar_mesa',{p_mesa:id,p_ativar:activate})).then(({error:failure})=>{
      if(failure)throw failure;
      setVersion(value=>value+1);
    }).catch(failure=>setError(errorMessage(failure))).finally(()=>setSaving(''));
  }
  return <section className="qr-sheet">
    <header className="qr-heading"><div><h1>QR das mesas</h1><p>{restaurant.nome} · {basic?'Cardápio QR':'FoodLive PDV'}</p>
      <p>{used} de 10 QRs em uso</p>
      {!basic&&<p>{active} funcionários ativos · {Math.max(0,10-active)} vagas disponíveis</p>}</div>
      <button type="button" disabled={!tables?.some(table=>table.ativo&&table.image)} onClick={()=>window.print()}>Imprimir QRs</button>
    </header>
    {error&&<p role="alert" className="notice">{error}</p>}
    {!tables&&!error?<p role="status">Carregando mesas…</p>:tables&&!tables.length?<p>Cadastre uma mesa ativa para gerar seu QR.</p>:
      <div className="qr-print-grid">{tables?.map(table=><article key={table.id} data-print={!!table.image&&table.ativo}>
        <h2>{table.nome}</h2>
        {table.image&&table.ativo&&<><img src={table.image} alt={'QR de '+table.nome} width={160} height={160}/>
          <div className="operation-actions"><a href={table.url} target="_blank" rel="noreferrer">Abrir cardápio</a><a href={table.image} download={table.nome+'.png'}>Baixar PNG</a></div></>}
        <button type="button" className="ghost" disabled={!!saving||!table.image&&used>=10} onClick={()=>change(table.id,!table.image)}>{table.image?'Desativar QR':'Ativar QR'}</button>
      </article>)}</div>}
  </section>;
}
