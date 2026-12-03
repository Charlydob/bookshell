'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const runtime = readFileSync(process.env.BOOKSHELL_NUTRITION_RUNTIME ||
  path.join(__dirname, '../scripts/modules/recipes/runtime.js'), 'utf8');
const date = '2026-12-03';
const root = 'recipes/nutrition';
function section(start, end) {
  const a = runtime.indexOf(start);
  const b = runtime.indexOf(end, a);
  assert.ok(a >= 0 && b > a, 'persistence seam must exist');
  return runtime.slice(a, b);
}
const clone = data => JSON.parse(JSON.stringify(data));
const snapshot = value => ({ val: () => clone(value) });

function makeFixture(overrides = {}) {
  const patchCalls = [];
  const status = { textContent: '' };
  const logs = { [date]: { waterMl: 750, meals: { lunch: { entries: [{ entryId: 'web', amount: 50 }] } } } };
  const remote = {
    dailyLogsByDate: { [date]: { meals: { lunch: { entries: [{ entryId: 'mcp' }, { entryId: 'web', amount: 50, refId: 'oats', unit: 'g', futureField: true }] } } } },
    products: { keyed: { id: 'oats', name: 'Oats', kept: 'server' }, mcp: { id: 'mcp', name: 'Salmon' } },
    macroTargets: { kcalTarget: 2000 }, barcodeMap: { '123': 'oats' },
  };
  remote.dailyLogsByDate[date].waterMl = 900;
  const getAt = trail => trail.reduce((obj, k) => obj?.[k], remote);
  const putAt = (trail, v) => {
    const leaf = trail.pop();
    trail.reduce((obj, k) => obj[k] ??= {}, remote)[leaf] = clone(v);
  };
  const c = vm.createContext({
    selectedMacroDate: date, nutritionRootPath: () => root, mealOrder: ['lunch'], db: {},
    ref: (_db, value) => value, cacheNutrition() {}, renderMacrosView() {},
    document: { getElementById: () => status }, $recipesPanelShopping: null,
    console: {warn() {}}, normalizeUnit: unit => unit,
    nutritionProducts: [], nutritionIntegrationConfig: {}, nutritionConsumptionGuidance: {},
    normalizeDailyLogs: logs => logs, dailyLogsByDate: logs, macroTargets: { kcalTarget: 1900 },
    getDailyLog: date => logs[date],
    normalizeNutritionProductEntry: product => product,
    update: async (_base, value) => {
      patchCalls.push(clone(value));
      for (const [key, field] of Object.entries(value)) putAt(key.split('/'), field);
    },
    runValueTransaction: async (target, mutate) => {
      const trail = target.slice(root.length + 1).split('/').filter(Boolean);
      const before = getAt(trail);
      const after = mutate(before);
      if (after === undefined) return { committed: false, snapshot: snapshot(before) };
      putAt(trail, after);
      return { committed: true, snapshot: snapshot(after) };
    },
    ...overrides,
  });
  vm.runInContext(
    section('  function nutritionProductRows(', '  function loadNutritionCache(') +
    section('  async function saveEditedConsumption(', '  function normalizeDate(') +
    section('  const nutritionMigrationAttempts =', '  function recalcRecipeNutrition('), c);
  return { c, remote, logs, patchCalls, status };
}

test('meal write changes only the entries leaf; water, goals and barcode map remain', async () => {
  const { c, remote, patchCalls } = makeFixture();
  assert.equal(await c.persistNutrition({ kind: 'meal', date, meal: 'lunch' }), true);
  assert.deepEqual(Object.keys(patchCalls[0]), [`dailyLogsByDate/${date}/meals/lunch/entries`]);
  assert.equal(remote.dailyLogsByDate[date].waterMl, 900);
  assert.deepEqual(remote.macroTargets, { kcalTarget: 2000 });
  assert.deepEqual(remote.barcodeMap, { '123': 'oats' });
  assert.equal(await c.persistNutrition({ kind: 'meal', date: '../malformed', meal: 'lunch' }), false);
  assert.equal(patchCalls.length, 1);
});

test('MCP keyed products render and a web save retains other products and server fields', async () => {
  const { c, remote } = makeFixture();
  assert.deepEqual(clone(c.nutritionProductRows({ mango: { name: 'Mango' }, filtered: null })), [{ id: 'mango', name: 'Mango' }]);
  assert.equal(await c.persistNutrition({ kind: 'products', product: { id: 'oats', name: 'Oats 200 g' } }), true);
  assert.equal(remote.products.keyed.kept, 'server');
  assert.equal(remote.products.keyed.name, 'Oats 200 g');
  assert.equal(remote.products.mcp.name, 'Salmon');
  assert.equal(remote.products.oats, undefined);
});

test('first synchronization never overwrites an existing remote nutrition tree', async () => {
  const { c, remote } = makeFixture({
    runValueTransaction: async (_target, mutate) => {
      assert.equal(mutate({ barcodeMap: { example: 'new' } }), undefined);
      assert.ok(mutate(null).dailyLogsByDate[date]);
      return { committed: false };
    },
  });
  assert.equal(await c.persistNutrition({ kind: 'migration' }), true);
  assert.deepEqual(remote.barcodeMap, { '123': 'oats' });
});

test('rejected saves show a visible warning instead of unhandled promises', async () => {
  let fail = true;
  const { c, status } = makeFixture({ update: async () => { if (fail) throw new Error('offline'); } });
  assert.equal(await c.persistNutrition({ kind: 'macroTargets' }), false);
  assert.match(status.textContent, /sin sincronizar/);
  fail = false;
  assert.equal(await c.persistNutrition({ kind: 'integrationConfig' }), true);
  assert.match(status.textContent, /sin sincronizar/);
  assert.equal(await c.persistNutrition({ kind: 'macroTargets' }), true);
  assert.equal(status.textContent, '');
});

test('modal edit preserves a simultaneous insert, unknown fields and the original ID', async () => {
  const { c, remote, logs } = makeFixture();
  const previous = { entryId: 'web', amount: 50, refId: 'oats', unit: 'g' };
  const next = { entryId: 'newly-generated', amount: 85, refId: 'oats', unit: 'g' };
  assert.equal(await c.saveEditedConsumption(date, 'lunch', previous, next), true);
  const updated = remote.dailyLogsByDate[date].meals.lunch.entries;
  assert.deepEqual(updated.map(e => e.entryId), ['mcp', 'web']);
  assert.equal(updated[1].amount, 85);
  assert.equal(updated[1].futureField, true);
  assert.equal(logs[date].meals.lunch.entries[1].amount, 85);
  assert.equal(await c.saveEditedConsumption(date, 'lunch', previous, next), false);
  assert.equal(await c.saveEditedConsumption(date, 'lunch', { ...previous, entryId: 'removed' }, next), false);
});

test('recipe expansion does not write nutrition and edit targets are pinned by date and ID', () => {
  assert.match(runtime, /openMacroProductModal\(found \|\| fallback, meal, consumedAmount \|\| 100, \{ meal, date: selectedMacroDate, entryId: entry.entryId \}/);
  assert.doesNotMatch(section('        entry.expanded = macroExpandedRecipes.has(entryId);', '      openMacroEntryEditor(meal, idx);'), /persistNutrition\(/);
});
