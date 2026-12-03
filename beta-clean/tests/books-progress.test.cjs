const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const source = readFileSync(require('node:path').join(__dirname, '../scripts/modules/books/runtime.js'), 'utf8');
test('Libros confirma página, fecha de finalización y diario juntos', async () => {
  const day='2026-12-03';
  let saved={books:{a:{pages:25,currentPage:20},b:{pages:30}},readingLog:{[day]:{a:2,b:4}},links:{b:'example'}};
  const c=vm.createContext({BOOKS_PATH:'u/books/books',READING_LOG_PATH:'u/books/readingLog',todayKey:()=>day,db:{},ref:(_,path)=>path,
    runTransaction:async (path,change)=>{assert.equal(path,'u/books');saved=change(saved);return {committed:true};}});
  vm.runInContext(source.slice(source.indexOf('const pendingBookProgress'),source.indexOf('async function submitBookPage')),c);
  assert.equal(await c.updateBookProgress('a',25),true);
  assert.equal(saved.books.a.status,'finished');
  assert.equal(saved.books.a.finishedOn,day);
  assert.equal(saved.readingLog[day].a,7);
  assert.equal(saved.readingLog[day].b,4);
  assert.equal(saved.links.b,'example');
  await c.updateBookProgress('a',21);
  assert.equal(saved.books.a.status,'reading');
  assert.equal(saved.readingLog[day].a,3);
});
