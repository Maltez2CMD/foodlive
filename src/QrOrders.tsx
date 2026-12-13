import { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { saleMoney } from './DailySales';
import './qr.css';

type Queue = {
  chamadas:{mesa_id:string;mesa:string;criado_em:string}[];
  reservas:{mesa_id:string;mesa:string}[];
  pedidos:{id:string;mesa_id:string;mesa:string;atendimento_id:string;criado_em:string;itens:{
    nome:string;quantidade:number;preco:number;observacoes?:string;adicionais:{nome:string;preco:number}[];
  }[]}[];
};
const empty:Queue={chamadas:[],reservas:[],pedidos:[]};
const decisionMessages:Record<string,string>={
  ACEITA:'Pedido enviado à produção.',
  RECUSADA:'Solicitação recusada.',
  EXPIRADA:'Solicitação encerrada.',
};

export function QrOrders({db,mesa,atendimento,onOpen}:{db:SupabaseClient;mesa?:string;atendimento?:string;onOpen?:(id:string)=>void}) {
  const [queue,setQueue]=useState(empty);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [decisionError,setDecisionError]=useState('');
  const [decisionStatus,setDecisionStatus]=useState('');
  const [online,setOnline]=useState(()=>navigator.onLine);
  const [announcement,setAnnouncement]=useState('');
  const request=useRef(0);
  const known=useRef(new Set<string>());
  const inFlight=useRef(false);
  async function refresh(){
    const run=++request.current;
    const {data:result,error:failure}=await db.rpc('qr_fila');
    if(failure)throw failure;
    const data=result as Queue;
    if(run!==request.current)return;
    const unseen=data.chamadas.find(c=>!known.current.has(c.mesa_id+c.criado_em));
    if(unseen)setAnnouncement(unseen.mesa+' chamou o garçom');
    known.current=new Set(data.chamadas.map(c=>c.mesa_id+c.criado_em));
    setQueue({...empty,...data});
    setError('');
  }
  useEffect(()=>{
    let current=true;
    const update=()=>{if(navigator.onLine)void refresh().catch(failure=>{
      if(current)setError(failure.message??String(failure));
    });};
    update();
    const updateConnection=()=>setOnline(navigator.onLine);
    const timer=window.setInterval(update,4500);
    window.addEventListener('online',update);
    window.addEventListener('online',updateConnection);
    window.addEventListener('offline',updateConnection);
    return ()=>{
      current=false;
      request.current++;
      clearInterval(timer);
      window.removeEventListener('online',update);
      window.removeEventListener('online',updateConnection);
      window.removeEventListener('offline',updateConnection);
    };
  },[db]);
  function act(id:string,rpc:string,args:Record<string,unknown>){
    if(inFlight.current||!navigator.onLine)return;
    inFlight.current=true;
    setBusy(id);setDecisionError('');setDecisionStatus('');
    const order=queue.pedidos.find(p=>p.id===id);
    if(order)setDecisionStatus(order.mesa+(args.p_aceitar?' · Enviando à produção…':' · Registrando recusa…'));
    void Promise.resolve(db.rpc(rpc,args)).then(({data,error:failure})=>{
      if(failure)throw failure;
      if((rpc==='abrir_atendimento'||rpc==='qr_aceitar_chamada')&&typeof data==='string')onOpen?.(data);
      if(order){
        setDecisionStatus(order.mesa+' · '+(decisionMessages[String(data)]??'Fila atualizada.'));
        setQueue(previous=>({...previous,pedidos:previous.pedidos.filter(p=>p.id!==id)}));
      }
      return refresh().catch(failure=>setError(failure.message??String(failure)));
    }).catch(failure=>{
      setDecisionStatus('');
      setDecisionError(order
        ? order.mesa+' · Não foi possível confirmar a ação. Confira a fila antes de tentar novamente. '+(failure.message??'')
        : failure.message??String(failure));
    }).finally(()=>{inFlight.current=false;setBusy('');});
  }
  const requests=queue.pedidos.filter(p=>(!mesa||p.mesa_id===mesa)&&(!atendimento||p.atendimento_id===atendimento));
  const calls=queue.chamadas.filter(c=>!mesa||c.mesa_id===mesa);
  return <>
    <span className="qr-sr" role="status">{announcement}</span>
    {(calls.length>0||queue.reservas.length>0||requests.length>0||error||decisionError||decisionStatus)&&<section className="qr-team-queue" aria-label="QR das mesas">
      <h3>QR das mesas</h3>
      {error&&<p role="alert" className="notice">{error}</p>}
      {decisionError&&<p role="alert" className="notice">{decisionError}</p>}
      {!online&&<p className="notice" role="status">Sem conexão. Reconecte para responder às solicitações.</p>}
      <p className="qr-decision-status" role="status">{decisionStatus}</p>
      {onOpen&&calls.map(c=><article key={c.mesa_id}><strong>{c.mesa} precisa de atendimento</strong><button type="button" disabled={!!busy||!online} onClick={()=>act(c.mesa_id,'qr_aceitar_chamada',{p_mesa:c.mesa_id,p_chamada_em:c.criado_em})}>Aceitar chamado</button></article>)}
      {onOpen&&queue.reservas.map(c=><article key={c.mesa_id}><strong>{c.mesa} reservada para você</strong><button type="button" disabled={!!busy||!online} onClick={()=>act(c.mesa_id,'abrir_atendimento',{p_mesa:c.mesa_id})}>Abrir comanda</button></article>)}
      {requests.map(p=><details key={p.id}>
        <summary>{p.mesa} · Aguardando resposta</summary>
        <ul>{p.itens.map((item,index)=><li key={index}><strong>{item.quantidade} × {item.nome} · {saleMoney.format(item.quantidade*(Number(item.preco)+item.adicionais.reduce((s,a)=>s+Number(a.preco),0)))}</strong>{item.adicionais.length>0&&<p>{item.adicionais.map(a=>a.nome).join(', ')}</p>}{item.observacoes&&<p>{item.observacoes}</p>}</li>)}</ul>
        <div className="operation-actions qr-decision-actions"><button type="button" disabled={!!busy||!online} onClick={()=>act(p.id,'qr_decidir',{p_id:p.id,p_aceitar:true})}>Aceitar e enviar</button><button type="button" className="ghost" disabled={!!busy||!online} onClick={()=>act(p.id,'qr_decidir',{p_id:p.id,p_aceitar:false})}>Recusar</button></div>
      </details>)}
    </section>}
  </>;
}
