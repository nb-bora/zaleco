import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OFFICE_MIME, officeInfo } from '../shared/utils/office.ts'
import { readUrlToken, signJwt, signUrlToken, verifyJwt } from '../server/utils/office.ts'

const f = (name, mime) => officeInfo({ kind: 'file', name, mime })
test('ce qui se modifie, se consulte ou ne s\'ouvre pas', () => {
  assert.deepEqual(f('a.DOCX', OFFICE_MIME.docx), { kind: 'word', ext: 'docx', editable: true, convertTo: null })
  assert.deepEqual(f('a.xls', 'application/vnd.ms-excel'), { kind: 'cell', ext: 'xls', editable: false, convertTo: 'xlsx' })
  assert.equal(f('a.odp', 'application/zip').convertTo, 'pptx')
  for (const [n, m] of [['photo.docx', 'image/png'], ['a.xlsx', OFFICE_MIME.docx], ['a.doc', 'application/pdf'], ['a.txt', 'text/plain'], ['a.zip', 'application/zip'], ['docx', OFFICE_MIME.docx]]) assert.equal(f(n, m), null, n)
  assert.equal(officeInfo({ kind: 'folder', name: 'a.docx' }), null)
})
test('JWT : signature, expiration et algorithme contrôlés', () => {
  const t = signJwt({ a: 1 }, 's')
  assert.equal(verifyJwt(t, 's').a, 1); assert.equal(verifyJwt(t, 'autre'), null)
  const [h, p, s] = t.split('.')
  assert.equal(verifyJwt(`${h}.${Buffer.from('{"a":2}').toString('base64url')}.${s}`, 's'), null)
  assert.equal(verifyJwt(`${Buffer.from('{"alg":"none"}').toString('base64url')}.${p}.`, 's'), null)
  assert.equal(verifyJwt(signJwt({ a: 1 }, 's', -120), 's'), null); assert.equal(verifyJwt('', 's'), null); assert.equal(verifyJwt(`${t}.x`, 's'), null)
})
test('jeton d\'adresse : un usage, une durée, et jamais interchangeable avec un JWT', () => {
  const c = { use: 'content', org: 'o', item: 'i', version: 'v', exp: Date.now() + 1000 }
  const t = signUrlToken(c, 's')
  assert.equal(readUrlToken(t, 'content', 's').version, 'v'); assert.equal(readUrlToken(t, 'callback', 's'), null); assert.equal(readUrlToken(t, 'content', 'x'), null)
  assert.equal(readUrlToken(signUrlToken({ ...c, exp: 1 }, 's'), 'content', 's'), null)
  assert.equal(readUrlToken(signJwt(c, 's'), 'content', 's'), null); assert.equal(verifyJwt(t, 's'), null)
  for (const bad of [undefined, '', '.', 'a.b', 3]) assert.equal(readUrlToken(bad, 'content', 's'), null)
})
