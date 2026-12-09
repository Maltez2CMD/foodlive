import {useEffect,useState,useRef} from 'react';
import type {FormEvent,ReactNode} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Restaurant} from '../Management';
import {Skeleton} from '../Design';
import {money,date,dt,msg,Notice,Metrics,useRpc} from './shared';
export function PlatformHealth({db,page}:{db:SupabaseClient;page:string}){
  const {data,error,loading,refresh}=useRpc<Record<string,unknown>>(db,'plataforma_saude');const health=page==='health';
  const config=useRpc<{email_suporte:string;telefone_suporte:string;notas_operacionais:string}>(db,'plataforma_configuracoes');
  return <section className="admin-suite"><div className="admin-title"><div><h1>{health?'Saúde do sistema':'Configurações gerais'}</h1><p>{health?'Diagnósticos verificados no banco, sem estimativas de disponibilidade.':'Identificação e estado da configuração da plataforma.'}</p></div><button className="ghost" onClick={refresh}>Verificar agora</button></div>{error&&<Notice>{error}</Notice>}{loading?<Skeleton/>:data&&<Metrics items={[
    ['Versão FoodLive',__FOODLIVE_VERSION__],['Identificador do build',__FOODLIVE_BUILD_ID__],
    ...Object.entries(data).map(([key,value])=>[({falhas_push:'Notificações com falha registrada',banco_conectado:'Conexão com o banco',verificado_em:'Verificado em',versao_postgres:'Versão PostgreSQL',pg_cron:'Extensão pg_cron',pg_net:'Extensão pg_net',vault:'Vault'} as Record<string,string>)[key]??key,typeof value==='boolean'?value?'Disponível':'Ausente':key==='verificado_em'?dt(value):String(value)] as [string,string|number])
  ]}/>}
    {!health&&<><p>As chaves secretas e as configurações de infraestrutura permanecem no Supabase e na hospedagem. Esta tela não expõe valores secretos.</p>{config.error&&<Notice>{config.error}</Notice>}{config.data&&<form className="platform-form platform-settings-form" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void db.rpc('plataforma_configuracoes_salvar',{p_email:f.get('email'),p_telefone:f.get('telefone'),p_notas:f.get('notas')}).then(({error})=>{if(error)window.alert(error.message);else{window.alert('Configurações salvas.');config.refresh();}});}}><label>E-mail de suporte<input name="email" type="email" maxLength={254} defaultValue={config.data.email_suporte}/></label><label>Telefone de suporte<input name="telefone" type="tel" maxLength={30} defaultValue={config.data.telefone_suporte}/></label><label>Notas operacionais internas<textarea name="notas" maxLength={2000} defaultValue={config.data.notas_operacionais}/></label><button disabled={config.loading}>Salvar configurações</button></form>}</>}
  </section>;
}
