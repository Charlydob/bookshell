const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const source = readFileSync(require('node:path').join(__dirname, '../scripts/modules/world/index.js'), 'utf8');

function fixture({ fail = false, conflict = false } = {}) {
  const calls = [];
  const state = { saved: [{ id:'logical', storageKey:'remote' }], places: [] };
  const world = { saved: { remote: { id:'logical', note:'original', extra:42 }, other: { id:'other' } },
    geography: { another: { id:'another' } }, stays: { existing:true } };
  if (conflict) world.geography.remote = {id:'occupied'};
  const context = vm.createContext({state, $id: () => null, showToast: (msg) => calls.push(msg),
    getCurrentUserDataRootKey: () => 'tester', auth:{}, console:{warn(){}},
    ref: (_, path) => path, db:{}, firebasePaths:{worldRoot: () => '/world', worldSaved: () => '/world/saved'},
    runTransaction: async (path, change) => {
      if (fail) throw new Error('offline');
      const value = change(path === '/world' ? world : world.saved.remote);
      calls.push([path, value]);
      return {committed:value !== undefined};
    }});
  vm.runInContext(source.slice(source.indexOf('const worldCollections'),source.indexOf('function openAddLocalModal')) +
    source.slice(source.indexOf('async function convertSaved'),source.indexOf('async function saveEdit')), context);
  return { calls, state, world, context };
}

test('Mundo convierte en una operación y conserva claves, campos y otros registros', async () => {
  const {calls, world, context} = fixture();
  await context.convertSaved('logical');
  assert.equal(calls[0][0], '/world');
  assert.equal(calls[0][1].saved.remote, undefined);
  assert.equal(calls[0][1].saved.other, world.saved.other);
  assert.equal(calls[0][1].geography.remote.extra,42);
  assert.equal(calls[0][1].stays,world.stays);
});

test('Mundo rechaza colisiones y no pierde la ficha si falla la red', async () => {
  const offline = fixture({fail:true});
  await offline.context.convertSaved('logical');
  assert.equal(offline.state.saved.length,1);
  assert.match(offline.calls[0],/No se guardó/);
  const collision = fixture({conflict:true});
  await collision.context.convertSaved('logical');
  assert.equal(collision.calls[0][1],undefined);
  assert.equal(collision.world.saved.remote.note,'original');
});

test('elegir otra ubicación en Estancias no borra sus fechas ni duración', () => {
  const stays = readFileSync(require('node:path').join(__dirname, '../scripts/modules/world/stays.js'), 'utf8');
  const values = new Map([['[data-world-stay-start]', {value:'2026-12-01'}],
    ['[data-world-stay-end]', {value:'2026-12-05'}], ['[data-world-stay-total-days]', {value:'5'}],
    ['[data-world-stay-country]', {value:'Suiza'}]]);
  const context = vm.createContext({document:{querySelector: key => values.get(key)},flagFromCountryCode:()=>''});
  vm.runInContext(stays.slice(stays.indexOf('function fillStayForm'),stays.indexOf('function renderSearchResults')),context);
  context.fillStayForm({country:'España'});
  assert.equal(values.get('[data-world-stay-country]').value,'España');
  assert.equal(values.get('[data-world-stay-start]').value,'2026-12-01');
  assert.equal(values.get('[data-world-stay-end]').value,'2026-12-05');
  assert.equal(values.get('[data-world-stay-total-days]').value,'5');
});
