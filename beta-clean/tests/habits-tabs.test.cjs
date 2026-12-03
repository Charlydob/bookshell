const vm=require('node:vm');
const assert=require('node:assert/strict');
const test=require('node:test');
const {readFileSync}=require('node:fs');
const source=readFileSync(require('node:path').join(__dirname,'../scripts/modules/habits/runtime.js'),'utf8');
test('Hábitos permite recorrer Hoy, Horario y Reportes sin ratón',()=>{
 const context=vm.createContext({});
 vm.runInContext(source.slice(source.indexOf('function nextHabitTabIndex('),source.indexOf('function bindEvents()')),context);
 const next=context.nextHabitTabIndex;
 assert.equal(next('ArrowLeft',0,3),2);
 assert.equal(next('ArrowRight',2,3),0);
 assert.equal(next('Home',2,3),0);
 assert.equal(next('End',0,3),2);
 assert.equal(next('Tab',0,3),-1);
});
