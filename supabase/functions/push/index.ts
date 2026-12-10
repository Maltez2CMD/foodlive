import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const allowed = /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)\/[A-Za-z0-9_./:~%+?&=-]+$/;
const labels: Record<string,string> = {NOVO:'Há um novo item na fila.',PRONTO:'Há um item pronto para retirada.',RECUSADO:'Um item foi recusado.',ATRASO:'Há um item em atraso.'};

async function authorized(received: string, secret: string) {
  if (!secret || !received) return false;
  const encoder = new TextEncoder();
  const [a,b] = await Promise.all([received,secret].map(value=>crypto.subtle.digest('SHA-256',encoder.encode(value))));
  const left=new Uint8Array(a);
  return new Uint8Array(b).reduce((difference,value,index)=>difference|(value^left[index]),0)===0;
}

Deno.serve(async req => {
  if(req.method!=='POST') return new Response(null,{status:405});
  if(!await authorized(req.headers.get('x-gastroflow-job')??'',Deno.env.get('PUSH_JOB_SECRET')??'')) return new Response(null,{status:403});
  const url=Deno.env.get('SUPABASE_URL');
  const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const subject=Deno.env.get('VAPID_SUBJECT');
  const publicKey=Deno.env.get('VAPID_PUBLIC_KEY');
  const privateKey=Deno.env.get('VAPID_PRIVATE_KEY');
  if(!url||!service||!subject||!publicKey||!privateKey) return new Response(null,{status:503});
  const db=createClient(url,service,{auth:{persistSession:false}});
  const {data,error}=await db.rpc('reservar_push');
  if(error) return new Response(null,{status:500});
  for (const entry of data??[]) {
    let failed=false;
    for (const row of entry.inscricoes) {
      if(!allowed.test(row.subscription.endpoint)) continue;
      try {
        await webpush.sendNotification(row.subscription,JSON.stringify({
          body:entry.tipo==='CHAMADA_MESA'&&row.mesa
            ? `${String(row.mesa).slice(0,80)} precisa de atendimento.`
            : labels[entry.tipo]??'Há uma atualização na operação.',
          tag:entry.id,chamada:entry.tipo==='CHAMADA_MESA',
        }),{vapidDetails:{subject,publicKey,privateKey},TTL:120,timeout:4500});
      } catch (error) {
        const status=Number((error as {statusCode?:number}).statusCode);
        if([404,410].includes(status)) {
          await db.from('push_subscriptions').delete().eq('id',row.id).eq('subscription->>endpoint',row.subscription.endpoint);
        } else failed=true;
      }
    }
    if(!failed||entry.tentativa>=3) {
      const result=await db.rpc('concluir_push',{p_id:entry.id,p_tentativa:entry.tentativa,p_falhou:failed});
      if(result.error) return new Response(null,{status:500});
    }
  }
  return Response.json({processadas:data?.length??0});
});
