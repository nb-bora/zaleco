import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DRIVE_CHUNK_BYTES as C, chunkCount, chunkLength, driveNameIssue, drivePreview, driveSize, driveType, freeName, roleOfRank, splitName } from '../shared/utils/drive.ts'

test('morceaux : sous la limite de Vercel, tailles exactes, rien hors du fichier', () => {
  assert.ok(C < 4.5 * 1000 * 1000)
  assert.equal(chunkCount(1), 1); assert.equal(chunkCount(C), 1); assert.equal(chunkCount(C + 1), 2)
  assert.equal(chunkLength(C + 10, 0), C); assert.equal(chunkLength(C + 10, 1), 10)
  for (const n of [2, -1, 0.5, NaN]) assert.equal(chunkLength(C + 10, n), 0)
})
test('noms refusés : vide, trop long, séparateurs, points seuls, inversion de lecture', () => {
  for (const bad of ['', '   ', 'x'.repeat(121), 'a/b', 'a\\b', '.', '..', 'a\u202Egpj.exe', 'a\nb']) assert.ok(driveNameIssue(bad), JSON.stringify(bad))
  for (const ok of ['Budget 2027.xlsx', 'Été à Yaoundé', '.gitignore', 'a'.repeat(120)]) assert.equal(driveNameIssue(ok), null, ok)
})
test('nom libre : numéro avant l\'extension, sans tenir compte des majuscules, 120 caractères au plus', () => {
  assert.equal(freeName('Budget.xlsx', []), 'Budget.xlsx')
  assert.equal(freeName('Budget.xlsx', ['BUDGET.xlsx']), 'Budget (2).xlsx')
  assert.equal(freeName('Budget.xlsx', ['Budget.xlsx', 'Budget (2).xlsx']), 'Budget (3).xlsx')
  assert.equal(freeName('v1.0', ['v1.0'], true), 'v1.0 (2)')
  const long = `${'a'.repeat(115)}.docx`
  const next = freeName(long, [long])
  assert.equal(next.length, 120); assert.ok(next.endsWith(' (2).docx'))
})
test('extension : le dernier point seulement, pas les fichiers cachés', () => {
  assert.deepEqual(splitName('a.b.docx'), ['a.b', '.docx']); assert.deepEqual(splitName('.env'), ['.env', '']); assert.deepEqual(splitName('LISEZMOI'), ['LISEZMOI', ''])
})
test('famille et aperçu : le type détecté passe avant l\'extension', () => {
  assert.equal(driveType({ kind: 'folder', name: 'a.docx' }), 'folder')
  assert.equal(driveType({ kind: 'file', name: 'a.DOCX', mime: 'application/zip' }), 'word')
  assert.equal(driveType({ kind: 'file', name: 'a.docx', mime: 'image/png' }), 'image')
  assert.equal(driveType({ kind: 'file', name: 'a.csv', mime: 'text/plain' }), 'excel')
  assert.equal(driveType({ kind: 'file', name: 'a.xyz', mime: 'application/octet-stream' }), 'other')
  assert.equal(drivePreview('application/pdf'), 'pdf'); assert.equal(drivePreview('application/zip'), null)
})
test('tailles et rôles', () => {
  assert.equal(driveSize(1), '1 octet'); assert.equal(driveSize(1536).replace(/\s/g, ' '), '1,5 Ko'); assert.equal(driveSize(250 * 1024 ** 2).replace(/\s/g, ' '), '250 Mo')
  assert.deepEqual([0, 1, 2, 3, 4].map(roleOfRank), [null, 'viewer', 'commenter', 'editor', 'owner'])
})
