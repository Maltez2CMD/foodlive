import { createClient } from 'npm:@supabase/supabase-js@2';

const headers = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
  Vary: 'Origin',
};
const roles = ['GERENTE','GARCOM','COZINHA','BAR','BALCAO','CAIXA'];

Deno.serve(async req => {
  const origin=req.headers.get('Origin');
  const allowed=['https://foodlive-six.vercel.app',...(Deno.env.get('FOODLIVE_ALLOWED_ORIGINS')??'').split(',').map(value=>value.trim())];
  const responseHeaders=origin&&allowed.includes(origin)?{...headers,'Access-Control-Allow-Origin':origin}:headers;
  const reply = (body:unknown,status=200) => new Response(JSON.stringify(body),{status,headers:responseHeaders});
  if(origin&&!allowed.includes(origin))return reply({error:'Origem não autorizada'},403);
  if(req.method==='OPTIONS') return new Response(null,{headers:responseHeaders});
  if(req.method!=='POST') return reply({error:'Método inválido'},405);
  try {
    const url=Deno.env.get('SUPABASE_URL')!;
    const anon=Deno.env.get('SUPABASE_ANON_KEY')!;
    const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const caller=createClient(url,anon,{global:{headers:{Authorization:req.headers.get('Authorization')??''}}});
    const {data:{user},error:authError}=await caller.auth.getUser();
    if(authError||!user) return reply({error:'Entre novamente para continuar'},401);
    const {data:identity,error:identityError}=await caller.rpc('identidade');
    const actor=identity?.[0];
    if(identityError||actor?.id!==user.id) return reply({error:'Não foi possível validar seu perfil. Atualize a sessão e tente novamente.'},403);

    const {nome,login,senha,perfil,setores,restaurante_id,funcionario_id,pode_gerenciar_equipe,ativo=true}=await req.json();
    if(typeof senha!=='string'||senha.length<8||senha.length>72){
      return reply({error:'Use uma senha entre 8 e 72 caracteres'},400);
    }
    const admin=createClient(url,key,{auth:{persistSession:false}});
    if(funcionario_id){
      const {data:target,error}=await caller.rpc('autorizar_senha_privada',{p_id:funcionario_id});
      if(error||!target) return reply({error:'Conta indisponível'},404);
      const limit=await caller.rpc('limitar_provisionamento');
      if(limit.error)return reply({error:'Tente novamente em instantes'},503);
      if(!limit.data)return reply({error:'Limite de operações atingido. Tente novamente mais tarde.'},429);
      const result=await admin.auth.admin.updateUserById(target,{password:senha});
      if(result.error) return reply({error:'O Supabase não aceitou a nova senha'},400);
      return reply({id:target});
    }
    if(typeof nome!=='string'||nome.trim().length<2||nome.length>100
      ||typeof login!=='string'||!/^[a-z0-9][a-z0-9._-]{1,39}$/.test(login)
      ||typeof ativo!=='boolean'||!roles.includes(perfil)||!Array.isArray(setores)
      ||(pode_gerenciar_equipe!==undefined&&typeof pode_gerenciar_equipe!=='boolean')){
      return reply({error:'Preencha nome, usuário, perfil e setores corretamente'},400);
    }
    const {data:restaurant,error:lookupError}=await caller.from('restaurantes')
      .select('slug,ativo').eq('id',restaurante_id).maybeSingle();
    if(lookupError||!restaurant?.ativo) return reply({error:'Escolha um restaurante ativo'},400);
    if(actor.perfil!=='SUPER_ADMIN'){
      if(actor.restaurante_id!==restaurante_id||!['PROPRIETARIO','GERENTE'].includes(actor.perfil))
        return reply({error:'Você não tem acesso a este restaurante.'},403);
      if(actor.perfil==='GERENTE'){
        const {data:manager,error:managerError}=await caller.from('usuarios')
          .select('pode_gerenciar_equipe').eq('id',user.id).eq('restaurante_id',restaurante_id).maybeSingle();
        if(managerError||!manager?.pode_gerenciar_equipe)
          return reply({error:'O proprietário ainda não liberou para você a gestão da equipe.'},403);
        if(perfil==='GERENTE') return reply({error:'Gerentes não podem criar outros gerentes.'},403);
      }
    }
    const limit=await caller.rpc('limitar_provisionamento');
    if(limit.error)return reply({error:'Tente novamente em instantes'},503);
    if(!limit.data)return reply({error:'Limite de operações atingido. Tente novamente mais tarde.'},429);
    const {data:account,error:createError}=await admin.auth.admin.createUser({
      email:login+'@'+restaurant.slug+'.interno',password:senha,email_confirm:true,
    });
    if(createError||!account.user){
      if(createError?.code==='email_exists'||createError?.code==='user_already_exists') return reply({error:'Este usuário já existe neste restaurante. Escolha outro login.'},409);
      if(createError?.code==='weak_password') return reply({error:'A senha não atende à política de segurança configurada no Supabase.'},400);
      return reply({error:'O Supabase não conseguiu criar a conta. Confira se o login já existe e se a senha é aceita.'},400);
    }
    const {error:linkError}=await caller.rpc('salvar_perfil_privado',{
      p_restaurante:restaurante_id,p_id:account.user.id,p_nome:nome,p_perfil:perfil,
      p_ativo:ativo,p_setores:setores,p_login:login,p_pode_gerenciar_equipe:pode_gerenciar_equipe===true,
    });
    if(linkError){
      // A lost RPC response may follow a committed transaction. Verify before compensating.
      const check=await admin.from('usuarios').select('id,restaurante_id,login').eq('id',account.user.id).maybeSingle();
      if(check.error)return reply({error:'Vínculo não confirmado. Consulte a equipe antes de tentar novamente.'},503);
      if(check.data?.restaurante_id===restaurante_id&&check.data.login===login)return reply({id:account.user.id});
      if(check.data)return reply({error:'A conta já tem um vínculo. Confira a equipe.'},409);
      if(!linkError.code||linkError.code.startsWith('PGRST0'))return reply({error:'Falha de conexão. Confira o vínculo no painel antes de repetir.'},503);
      const cleanup=await admin.auth.admin.deleteUser(account.user.id);
      if(cleanup.error)console.error('Falha ao remover conta sem vínculo',cleanup.error.code);
      return reply({error:linkError.message||'Não foi possível vincular o usuário. Confira o perfil e os setores.'},400);
    }
    return reply({id:account.user.id});
  }catch{
    console.error('Falha ao gerenciar funcionário');
    return reply({error:'Falha ao gerenciar a conta'},500);
  }
});

