import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Execute the actual Deno handler. Only Auth and PostgREST are substituted here.
const source=readFileSync(new URL('../supabase/functions/funcionarios/index.ts',import.meta.url),'utf8').trimStart().replace(/^import .*;$/m,'');
const code=ts.transpile(source,{target:ts.ScriptTarget.ES2022});
function environment(role,delegated,linkResult={},limited=false){
  let handler,created=0,linked=0,removed=0;
  const actor={id:'actor',perfil:role,restaurante_id:'tenant'};
  const caller={
    auth:{getUser:async()=>({data:{user:{id:'actor'}}})},
    rpc:async name=>{if(name==='identidade')return {data:[actor]};if(name==='limitar_provisionamento')return {data:!limited};linked++;return linkResult;},
    from:table=>{const query={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:table==='usuarios'?{pode_gerenciar_equipe:delegated}:{slug:'teste',ativo:true}})};return query;},
  };
  const admin={auth:{admin:{
    createUser:async()=>{created++;return {data:{user:{id:'new'}}};},
    deleteUser:async()=>{removed++;return {};},
  }},from:()=>{const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:null})};return q;}};
  vm.runInNewContext(code,{Response,console,Deno:{serve:fn=>{handler=fn;},env:{get:x=>x}},createClient:(_,key)=>key==='SUPABASE_SERVICE_ROLE_KEY'?admin:caller});
  return {send:async(overrides={})=>handler(new Request('https://example.org',{method:'POST',body:JSON.stringify({nome:'Maria',login:'maria',senha:'inicial123',perfil:'GARCOM',setores:[],restaurante_id:'tenant',...overrides})})),counts:()=>[created,linked,removed]};
}
test('Super-admin, proprietário e gerente delegado podem provisionar a equipe autorizada',async()=>{
  for(const role of ['SUPER_ADMIN','PROPRIETARIO','GERENTE']){
    const env=environment(role,true);assert.equal((await env.send()).status,200);assert.deepEqual(env.counts(),[1,1,0]);
  }
});
test('bloqueia provisionamento quando o limite do usuário foi atingido',async()=>{
  const env=environment('PROPRIETARIO',true,{},true);
  assert.equal((await env.send()).status,429);
  assert.deepEqual(env.counts(),[0,0,0]);
});
test('nega criação antes de chamar Auth para perfil, restaurante ou delegação inválidos',async()=>{
  for(const [role,delegated,overrides] of [['GARCOM',false,{}],['GERENTE',false,{}],['GERENTE',true,{perfil:'GERENTE'}],['PROPRIETARIO',false,{restaurante_id:'outro'}]]){
    const env=environment(role,delegated);assert.equal((await env.send(overrides)).status,403);assert.deepEqual(env.counts(),[0,0,0]);
  }
});
test('compensa recusa SQL definitiva após conferir o vínculo',async()=>{
  const env=environment('PROPRIETARIO',false,{error:{code:'P0001',message:'Setor inválido'}});
  assert.equal((await env.send()).status,400);assert.deepEqual(env.counts(),[1,1,1]);
});
