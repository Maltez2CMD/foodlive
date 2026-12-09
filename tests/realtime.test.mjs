import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/realtime.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { watchChanges } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));

test('eventos agrupados, reconexão e descarte da inscrição', async t => {
  const previous = ['navigator', 'window', 'document'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const network = { onLine: true };
  const browser = new EventTarget();
  const document = Object.assign(new EventTarget(), { hidden: false });
  let stop;
  for (const [name, value] of Object.entries({ navigator: network, window: browser, document })) {
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  t.after(() => {
    stop?.();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });

  const listeners = [];
  let subscriptionStatus;
  let removed = false;
  let calls = 0;
  let release;
  const initialRequest = new Promise(resolve => { release = resolve; });
  const channel = {
    on(_event, filter, handler) { listeners.push({ filter, handler }); },
    subscribe(handler) { subscriptionStatus = handler; },
  };
  const db = { channel: () => channel, removeChannel: value => { removed = value === channel; } };
  stop = watchChanges(db, 'empresa-a', ['produtos', { table: 'usuarios', filter: 'id=eq.usuario-a' }], async () => {
    calls++;
    if (calls === 1) await initialRequest;
  }, assert.fail);

  assert.deepEqual(listeners.map(entry => entry.filter.filter), ['restaurante_id=eq.empresa-a', 'id=eq.usuario-a']);
  subscriptionStatus('SUBSCRIBED');
  listeners[0].handler();
  listeners[0].handler();
  await wait(220);
  assert.equal(calls, 1);
  release();
  await wait(220);
  assert.equal(calls, 2);

  network.onLine = false;
  listeners[1].handler();
  await wait(220);
  assert.equal(calls, 2);
  network.onLine = true;
  browser.dispatchEvent(new Event('online'));
  await wait(220);
  assert.equal(calls, 3);

  stop();
  assert.equal(removed, true);
  listeners[0].handler();
  await wait(220);
  assert.equal(calls, 3);
});
