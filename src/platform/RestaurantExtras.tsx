import {useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
type RestaurantFile={id:string;nome:string;mesas:number;pedidos:number;funcionarios:number;proprietario:string|null;whatsapp:string|null};
export function RestaurantExtras({db,page,restaurant:r,reload}:{db:SupabaseClient;page:string;restaurant:RestaurantFile;reload:()=>Promise<void>}){
  const [message,setMessage]=useState('');
  const [rows,setRows]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let current=true;
    async function read(){
      if(!['historico','financeiro','suporte'].includes(page))return;
      setBusy(true);
      const result=page==='historico'?await db.from('auditoria').select('acao,criado_em').eq('restaurante_id',r.id).order('criado_em',{ascending:false}).limit(100)
        :page==='financeiro'?await db.rpc('plataforma_cobrancas',{p_restaurante:r.id})
        :await db.rpc('plataforma_suporte_listar',{p_restaurante:r.id});
      if(!current)return;
      if(result.error)setMessage(result.error.message);
      else setRows((result.data??[]).map((x:Record<string,string>)=>page==='historico'?new Date(x.criado_em).toLocaleString('pt-BR')+' · '+x.acao:
        page==='suporte'?x.assunto+' · '+x.status:x.descricao+' · '+x.situacao+' · saldo '+Number(x.saldo).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})));
      setBusy(false);
    }
    void read();return()=>{current=false;};
  },[db,page,r.id]);
  if(page==='visao')return <section><h2>{r.nome}</h2><p>{r.proprietario??'Proprietário pendente'}</p><p>{r.mesas} mesas · {r.funcionarios} funcionários · {r.pedidos} pedidos registrados</p></section>;
  const fields=[['nome','Nome fantasia'],['razao_social','Razão social'],['documento','CPF ou CNPJ'],['email_contato','E-mail'],['whatsapp','Telefone'],['endereco','Endereço'],['observacao_admin','Observações internas']];
  if(page==='cadastro')return <form onSubmit={async e=>{
    e.preventDefault();if(busy)return;setBusy(true);
    const f=new FormData(e.currentTarget);
    try{const {error}=await db.rpc('plataforma_restaurante_atualizar',{p_id:r.id,p_nome:f.get('nome'),p_razao_social:f.get('razao_social'),p_documento:f.get('documento'),p_email:f.get('email_contato'),p_telefone:f.get('whatsapp'),p_endereco:f.get('endereco'),p_observacao:f.get('observacao_admin')});if(error)throw error;await reload();setMessage('Dados salvos.');}
    catch(error){setMessage(String((error as Error).message));}finally{setBusy(false);}
  }}>{fields.map(([key,label])=><label key={key}>{label}<input name={key} required={key==='nome'} type={key==='email_contato'?'email':'text'} defaultValue={String(Reflect.get(r,key)??'')}/></label>)}<button disabled={busy}>Salvar dados</button><p role="status">{message}</p></form>;
  return <section>{message?<p role="alert">{message}</p>:busy?<p>Carregando…</p>:rows.length?<ol>{rows.map((row,i)=><li key={i}>{row}</li>)}</ol>:<p>Nenhum registro para este restaurante.</p>}</section>;
}
