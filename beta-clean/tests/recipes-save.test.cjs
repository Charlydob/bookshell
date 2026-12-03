const vm=require('node:vm');
const assert=require('node:assert/strict');
const test=require('node:test');
const {readFileSync}=require('node:fs');
const source=readFileSync(require('node:path').join(__dirname,'../scripts/modules/recipes/runtime.js'),'utf8');
test('Recetas guarda o elimina copia actual y antigua en la misma operación',async()=>{
  let call;
  const c=vm.createContext({recipesRootPath:()=>'/recipe-root',RECIPES_ROOT_RESERVED_KEYS:new Set(['water']),
    RECIPES_ITEMS_NODE_KEY:'items',db:{},normalizeRecipeFields:x=>x,ref:(_,path)=>path,update:async(...args)=>{call=args;}});
  vm.runInContext(source.slice(source.indexOf('  async function writeRecipeCopies'),source.indexOf('  async function persistRecipe')),c);
  await c.writeRecipeCopies('r1',{title:'Pan'});
  assert.equal(call[0],'/recipe-root');
  assert.equal(call[1]['items/r1'].title,'Pan');
  assert.equal(call[1].r1.title,'Pan');
  await c.writeRecipeCopies('r1',null);
  assert.equal(call[1].r1,null);
  assert.equal(call[1]['items/r1'],null);
  await assert.rejects(c.writeRecipeCopies('water',null));
});

test('añadir una comida conserva filas concurrentes y evita repetir el mismo identificador',async()=>{
 const rows=[{entryId:'another'}];
 const c=vm.createContext({
   selectedMacroDate:'2026-12-03',mealOrder:['breakfast'],
   changeMealEntries:async(date,meal,change)=>{assert.equal(date,'2026-12-03');assert.equal(meal,'breakfast');return change(rows);},
 });
 vm.runInContext(source.slice(source.indexOf('  async function persistConsumptionEntry('),source.indexOf('  async function saveEditedConsumption(')),c);
 const update=await c.persistConsumptionEntry({entryId:'new'},{meal:'breakfast'});
 assert.equal(update.length,2);
 assert.equal(update[1],rows[0]);
 assert.equal(await c.persistConsumptionEntry({entryId:'another'},{meal:'breakfast'}),rows);
});
