import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

export function PlatformMfa({db,onVerified}:{db:SupabaseClient;onVerified:()=>Promise<void>}){
  const [factor,setFactor]=useState('');
  const [loaded,setLoaded]=useState(false);
  const [secret,setSecret]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const started=useRef(false);

  async function load(){
    setError('');
    const {data,error}=await db.auth.mfa.listFactors();
    if(error){setError('Não foi possível consultar o autenticador. Tente novamente.');return;}
    setFactor(data.totp[0]?.id??'');
    setLoaded(true);
  }
  useEffect(()=>{void load();},[db]);

  async function enroll(){
    if(started.current)return;
    started.current=true;setBusy(true);setError('');
    try{
      const existing=await db.auth.mfa.listFactors();
      if(existing.error)throw existing.error;
      if(existing.data.totp[0]){setFactor(existing.data.totp[0].id);return;}
      for(const entry of existing.data.all){
        if(entry.factor_type==='totp'&&entry.status==='unverified'){
          const removed=await db.auth.mfa.unenroll({factorId:entry.id});
          if(removed.error)throw removed.error;
        }
      }
      const {data,error}=await db.auth.mfa.enroll({factorType:'totp'});
      if(error)throw error;
      setFactor(data.id);
      setSecret(data.totp.secret);
    }catch{setError('Não foi possível configurar o autenticador. Tente novamente.');}
    finally{started.current=false;setBusy(false);}
  }

  async function verify(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(started.current||!factor)return;
    const code=String(new FormData(event.currentTarget).get('code')??'').trim();
    if(!/^\d{6}$/.test(code))return;
    started.current=true;setBusy(true);setError('');
    try{
      const {error}=await db.auth.mfa.challengeAndVerify({factorId:factor,code});
      if(error){setError('Código inválido ou expirado. Confira o aplicativo autenticador.');return;}
      setSecret('');
      await onVerified();
    }catch{setError('Não foi possível validar o acesso. Tente novamente.');}
    finally{started.current=false;setBusy(false);}
  }

  return <section className="formcard">
    <h1>Verificação em duas etapas</h1>
    {error&&<p className="notice" role="alert">{error}</p>}
    {!loaded&&(error?<button onClick={()=>void load()}>Tentar novamente</button>:<p role="status">Consultando autenticador…</p>)}
    {loaded&&!factor&&<>
      <p>Vincule um aplicativo autenticador para acessar o painel do FoodLive.</p>
      <button disabled={busy} onClick={()=>void enroll()}>Configurar autenticador</button>
    </>}
    {secret&&<label>Chave de configuração<input readOnly value={secret} autoComplete="off" spellCheck={false}/></label>}
    {secret&&<p>No aplicativo autenticador, adicione uma conta com a chave acima e selecione o tipo baseado em tempo.</p>}
    {factor&&<form onSubmit={verify}>
      <label>Código do autenticador<input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required/></label>
      <button disabled={busy}>{busy?'Verificando…':'Verificar código'}</button>
    </form>}
  </section>;
}
