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
  assert.match(form,/noteForm\.dataset\.pendingNewNoteId/);
  assert.match(form,/closeNoteModal\(\{ afterSave:true \}\)/);
});
