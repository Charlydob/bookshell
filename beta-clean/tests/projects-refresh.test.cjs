const vm = require('node:vm');
const assert = require('node:assert/strict');
const {readFileSync}=require('node:fs');
const test=require('node:test');
const source=readFileSync(require('node:path').join(__dirname,'../scripts/modules/projects/index.js'),'utf8');
const refresh=source.slice(source.indexOf('let refreshVersion'),source.indexOf('function progress('));
test('una respuesta antigua no pisa proyectos que se cargaron después', async()=>{
  const requests=[];
  const S={pendingTasks:new Set(),tab:'overview'};
  const c=vm.createContext({S,api:()=>new Promise(resolve=>requests.push(resolve)),render(){}});
  vm.runInContext(refresh,c);
  const before=c.refresh(), after=c.refresh();
  requests[1]({projects:['actual']});await after;
  requests[0]({projects:['antiguo']});await before;
  assert.deepEqual(S.projects,['actual']);
});
test('si la carga inicial falla, Proyectos muestra un botón para reintentar', async()=>{
  const root={querySelector:()=>({addEventListener(type){assert.equal(type,'click');}})};
  const c=vm.createContext({S:{pendingTasks:new Set()},api:async()=>{throw Error('offline');},
    document:{getElementById:()=>root}});
  vm.runInContext(refresh,c);
  await c.refresh();
  assert.match(root.innerHTML,/Reintentar/);
});
