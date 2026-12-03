const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const test = require('node:test');
const source = readFileSync(require('node:path').join(__dirname, '../scripts/modules/notes/runtime.js'), 'utf8');
test('Notas confirma el registro antes de borrar adjuntos o modificar la carpeta', () => {
  const form = source.split('$id("notes-note-form")?.addEventListener("submit"')[1].split('$id("notes-note-modal-close")')[0];
  const create = form.indexOf('await createNote(state.rootPath');
  const edit = form.indexOf('await updateNote(state.rootPath');
  for (const effect of ['deleteNoteAttachmentImageAsset(', 'deleteNoteImageAsset(', 'updateFolderDefaultNoteKind(']) {
    assert.ok(form.indexOf(effect) > create && create > edit && edit > 0);
  }
  assert.match(form,/expectedUpdatedAt:openedNoteVersion/);
  assert.match(form,/noteForm\.dataset\.pendingNewNoteId/);
  assert.match(form,/closeNoteModal\(\{ afterSave:true \}\)/);
});

test('editar una nota antigua rechaza conflictos sin borrar otros campos remotos', async () => {
  const vm = require('node:vm');
  const data = readFileSync(require('node:path').join(__dirname,'../scripts/modules/notes/persist/notes-datasource.js'),'utf8');
  let stored={title:'Reciente', updatedAt:4, otherField:'conservar'};
  const c=vm.createContext({db:{},ref:(_,path)=>path,mapNoteToDb:x=>x,
    runTransaction:async(_, mutate)=>{const next=mutate(stored);if(next)stored=next;return {committed:!!next};}});
  vm.runInContext(data.slice(data.indexOf('export async function updateNote('),data.indexOf('export async function deleteNote(')).replace('export ',''),c);
  await assert.rejects(c.updateNote('root','a',{title:'Desactualizada'},{expectedUpdatedAt:3}),{code:'NOTE_CHANGED'});
  assert.equal(stored.title,'Reciente');
  await c.updateNote('root','a',{title:'Editada'},{expectedUpdatedAt:4});
  assert.equal(stored.title,'Editada');
  assert.equal(stored.otherField,'conservar');
});
