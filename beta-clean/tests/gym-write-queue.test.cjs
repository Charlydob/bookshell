const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const source = readFileSync(require('node:path').join(__dirname, '../scripts/modules/gym/runtime.js'), 'utf8');

test('Gym mueve una sesión en una sola escritura y conserva la cola si falla la primera', async () => {
  let pending = JSON.stringify([{op:'set',path:'other/gym/x',payload:{private:true}}]);
  let rejectWrite = true;
  const calls = [];
  const context = vm.createContext({ basePath:'mine/gym', db:{}, navigator:{onLine:false}, console:{warn(){}}, structuredClone,
    localStorage:{getItem:()=>pending,setItem:(_, value)=>{pending=value;}}, ref:(_, path)=>path, GYM_OUTBOX_KEY:'test',
    set:async (...args)=>{calls.push(args);if(rejectWrite)throw Error('offline');}, remove: async()=>{},
    update:async (...args)=>calls.push(args), persistGymCache(){} });
  vm.runInContext('let gymDrainPromise = null, gymVolatileOutbox = null;\n' + source.slice(source.indexOf('  function getGymOutbox()'),source.indexOf('  function persistGymScreen')),context);
  await context.writeGymSet('mine/gym/first',{a:1});
  const session = {id:'x',date:'2026-12-02',name:'A'};
  await context.persistGymDateMove('cardio','2026-12-01',session);
  session.name = 'B';
  context.navigator.onLine = true;
  await context.drainGymOutbox();
  assert.equal(JSON.parse(pending).length,3);
  rejectWrite = false;
  await context.drainGymOutbox();
  assert.equal(calls.at(-1)[0],'mine/gym/cardio');
  assert.equal(calls.at(-1)[1]['2026-12-01/x'],null);
  assert.equal(calls.at(-1)[1]['2026-12-02/x'].name,'A');
  assert.equal(JSON.parse(pending)[0].path,'other/gym/x');
});

test('la cola está inicializada antes de que el módulo pueda sincronizar', () => {
  assert.ok(source.indexOf('let gymDrainPromise = null') < source.indexOf('  init();'));
});
