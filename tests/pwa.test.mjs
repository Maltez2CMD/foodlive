import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const code=await readFile(new URL('../dist/sw.js',import.meta.url),'utf8');
function setup(tabs = []) {
  const handlers=new Map();
  const purged=[], files=[], notifications=[], opened=[];
  let version;
  const cache={addAll: entries=>files.push(...entries),match:path=>path==='/'?'FoodLive':undefined};
  vm.runInNewContext(code,{
    URL, fetch:async()=>{throw new Error('offline');},
    self:{
      location:{origin:'https://gastroflow.example'},
      addEventListener:(type,fn)=>handlers.set(type,fn),
      clients:{claim(){},matchAll:async()=>tabs,openWindow:async path=>opened.push(path)},
      registration:{showNotification:(title,options)=>notifications.push({title,options})},
    },
    caches:{open:async key=>{version=key;return cache;},keys:async()=>[version,'gastroflow-shell-antigo','outro-app'],delete:async key=>purged.push(key)},
  });
  return {handlers,purged,files,notifications,opened};
}
test('instala a interface e limpa apenas caches antigos do FoodLive',async()=>{
  const {handlers,purged,files}=setup();
  let job;
  const waitUntil=value=>{job=value;};
  handlers.get('install')({waitUntil});await job;
  assert.ok(files.includes('/manifest.webmanifest'));
  assert.ok(files.some(path=>/^\/assets\/.*\.js$/.test(path)));
  assert.ok(files.some(path=>/^\/assets\/.*\.css$/.test(path)));
  handlers.get('activate')({waitUntil});await job;
  assert.deepEqual(purged,['gastroflow-shell-antigo']);
});
test('permite navegar offline e preserva chamadas ao Supabase e operações de escrita',async()=>{
  const {handlers}=setup();
  const fetch=handlers.get('fetch');
  let job;
  const respondWith=value=>{job=value;};
  fetch({request:{url:'https://gastroflow.example/r/cozinha',method:'GET',mode:'navigate'},respondWith});
  assert.equal(await job,'FoodLive');
  job=undefined;
  fetch({request:{url:'https://supabase.example/rest/v1/pedidos',method:'GET'},respondWith});
  fetch({request:{url:'https://gastroflow.example/pedidos',method:'POST'},respondWith});
  assert.equal(job,undefined);
});
test('usa mensagem genérica quando o payload de push é inválido',async()=>{
  const {handlers,notifications}=setup();
  let job;
  handlers.get('push')({data:{json(){throw new Error('inválido');}},waitUntil:value=>{job=value;}});
  await job;
  assert.equal(notifications[0].title,'FoodLive');
  assert.equal(notifications[0].options.body,'Há uma atualização na operação.');
});
test('manifest é instalável e referencia ícones com dimensões corretas',async()=>{
  const manifest=JSON.parse(await readFile(new URL('../dist/manifest.webmanifest',import.meta.url),'utf8'));
  assert.equal(manifest.display,'standalone');
  assert.equal(manifest.start_url,'/entrar');
  for(const icon of manifest.icons){
    const png=await readFile(new URL('../dist'+icon.src,import.meta.url));
    assert.equal(png.toString('ascii',1,4),'PNG');
    assert.equal(png.readUInt32BE(16)+'x'+png.readUInt32BE(20),icon.sizes);
  }
});
test('abre a área de trabalho ao tocar no chamado com a apresentação aberta',async()=>{
  const {handlers,opened}=setup([{url:'https://gastroflow.example/'}]);
  let job;
  handlers.get('notificationclick')({
    notification:{data:{chamada:true},close(){}},
    waitUntil:value=>{job=value;},
  });
  await job;
  assert.deepEqual(opened,['/entrar#/notices']);
});
