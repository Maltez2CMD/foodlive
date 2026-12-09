import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import ts from 'typescript';
const source=readFileSync(new URL('../src/permissions.ts',import.meta.url),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {managesTeam,canEditEmployee,operationalRoles}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
test('dono administra todos os perfis operacionais',()=>{
  for(const role of Object.keys(operationalRoles))assert.equal(canEditEmployee('PROPRIETARIO',role),true);
  assert.equal(canEditEmployee('PROPRIETARIO','SUPER_ADMIN'),false);
});
test('delegação não permite administrar outros gerentes ou o proprietário',()=>{
  for(const role of ['GERENTE','PROPRIETARIO','SUPER_ADMIN'])assert.equal(canEditEmployee('GERENTE',role,true),false);
  assert.equal(canEditEmployee('GERENTE','CAIXA',true),true);
  for(const role of ['GARCOM','COZINHA','BAR','BALCAO','CAIXA'])assert.equal(managesTeam(role,true),false);
  assert.equal(managesTeam('GERENTE',false),false);
});
test('migrações não contêm delimitadores de função incompletos',()=>{
  const dir=new URL('../supabase/migrations/',import.meta.url);
  for(const file of readdirSync(dir)){
    const sql=readFileSync(new URL(file,dir),'utf8');
    assert.doesNotMatch(sql,/(?:\bas |^end |^do |^)\$(?:;|\s*$| declare)/im,file);
    assert.equal((sql.match(/\$\$/g)??[]).length%2,0,file);
  }
});
