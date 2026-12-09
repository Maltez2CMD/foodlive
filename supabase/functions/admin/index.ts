import { createClient } from 'npm:@supabase/supabase-js@2';
const headers = {'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Content-Type':'application/json',Vary:'Origin'};
Deno.serve(async req=>{
 const origin=req.headers.get('Origin');
 const allowed=['https://foodlive-six.vercel.app',...(Deno.env.get('FOODLIVE_ALLOWED_ORIGINS')??'').split(',').map(value=>value.trim())];
 const responseHeaders=origin&&allowed.includes(origin)?{...headers,'Access-Control-Allow-Origin':origin}:headers;
 const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:responseHeaders});
 if(origin&&!allowed.includes(origin))return reply({error:'Origem não autorizada'},403);
 if(req.method==='OPTIONS') return new Response(null,{headers:responseHeaders});
 if(req.method!=='POST') return reply({error:'Método inválido'},405);
 try {
 const url=Deno.env.get('SUPABASE_URL')!, anon=Deno.env.get('SUPABASE_ANON_KEY')!, key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
 const caller=createClient(url,anon,{global:{headers:{Authorization:req.headers.get('Authorization')??''}}});
 const {data:{user},error:authError}=await caller.auth.getUser();
 const {data:identity,error}=await caller.rpc('identidade');
 if(authError||!user||error||identity?.[0]?.id!==user.id||identity?.[0]?.perfil!=='SUPER_ADMIN') return reply({error:'Sem permissão'},403);
 const limit=await caller.rpc('limitar_provisionamento');
 if(limit.error)return reply({error:'Tente novamente em instantes'},503);
 if(!limit.data)return reply({error:'Limite de operações atingido. Tente novamente mais tarde.'},429);
 const {acao,anterior,motivo,usuario_id,restaurante_id,nome,email,senha}=await req.json();
 const admin=createClient(url,key,{auth:{persistSession:false}});
 if(acao==='redefinir_senha'){
   if(typeof usuario_id!=='string'||typeof senha!=='string'||senha.length<8||senha.length>72) return reply({error:'Informe um usuário e uma senha entre 8 e 72 caracteres'},400);
   const {data:target,error:permissionError}=await caller.rpc('plataforma_autorizar_senha',{p_id:usuario_id});
   if(permissionError||!target) return reply({error:'Usuário indisponível para redefinição'},404);
   const {error:updateError}=await admin.auth.admin.updateUserById(target,{password:senha});
   if(updateError?.code==='weak_password') return reply({error:'A senha não atende à política de segurança configurada no Supabase'},400);
   if(updateError) return reply({error:'O Supabase não aceitou a nova senha'},400);
   return reply({id:target});
 }
 if(typeof nome!=='string'||nome.trim().length<2||nome.length>100||typeof email!=='string'||!email.includes('@')||email.toLowerCase().endsWith('.interno')||typeof senha!=='string'||senha.length<8||senha.length>72) return reply({error:'Dados inválidos; senha mínima de 8 caracteres'},400);
 const {data:r,error:lookupError}=await caller.from('restaurantes').select('ativo').eq('id',restaurante_id).maybeSingle();
 if(lookupError){
   console.error('Consulta de restaurante falhou',lookupError.code);
   return reply({error:'Não foi possível consultar o restaurante no Supabase'},500);
 }
 if(!r) return reply({error:'Restaurante não encontrado'},404);
 if(!r.ativo) return reply({error:'Ative o restaurante antes de vincular o proprietário'},409);
 const {data:u,error:e}=await admin.auth.admin.createUser({email:email.trim().toLowerCase(),password:senha,email_confirm:true});
 if(e?.code==='email_exists'||e?.code==='user_already_exists') return reply({error:'Este e-mail já está cadastrado no Supabase. Use um e-mail de teste diferente'},409);
 if(e?.code==='weak_password') return reply({error:'A senha não atende à política do Supabase Auth deste projeto'},400);
 if(e||!u.user) return reply({error:'Não foi possível criar usuário'},400);
 const {error:p}=acao==='substituir'?await caller.rpc('substituir_proprietario',{p_restaurante:restaurante_id,p_anterior:anterior,p_novo:u.user.id,p_nome:nome,p_email:email.trim().toLowerCase(),p_motivo:motivo}):await caller.rpc('registrar_proprietario',{p_id:u.user.id,p_restaurante:restaurante_id,p_nome:nome,p_login:email.trim().toLowerCase()});
 if(p){const check=await admin.from('usuarios').select('id').eq('id',u.user.id).maybeSingle();if(check.data)return reply({id:u.user.id});if(!check.error&&p.code&&!p.code.startsWith('PGRST0'))await admin.auth.admin.deleteUser(u.user.id);return reply({error:'Não foi possível confirmar o vínculo do proprietário. Consulte a ficha do restaurante.'},400);}
 return reply({id:u.user.id});
 }catch{return reply({error:'Falha na operação'},500);}
});



