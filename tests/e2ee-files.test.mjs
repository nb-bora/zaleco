// Pièces jointes chiffrées de bout en bout : chiffrement du fichier, emballage dans le message, liste de types sûrs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sealFile, openFile, packMessage, unpackMessage, safeMime, SEALED_MARK, MAX_SEALED_ATTS } from '../shared/utils/e2ee-files.ts'

const ID = '0b1e6a3c-1234-4abc-9def-001122334455'
const att = async (over = {}) => {
  const s = await sealFile(new TextEncoder().encode('contenu'))
  return { id: ID, kind: 'image', name: 'photo.png', mime: 'image/png', size: 7, width: 640, height: 480, durationMs: null, waveform: null, key: s.key, iv: s.iv, ...over }
}

test('fichier : aller-retour, le blob chiffré ne contient pas le clair', async () => {
  const plain = new TextEncoder().encode('Plan confidentiel — lot 7 '.repeat(50))
  const { cipher, key, iv } = await sealFile(plain)
  assert.equal(cipher.length, plain.length + 16, 'étiquette GCM de 16 octets')
  assert.ok(!Buffer.from(cipher).includes(Buffer.from('Plan confidentiel')), 'rien de lisible dans le blob')
  assert.deepEqual(Buffer.from(await openFile(cipher, key, iv)), Buffer.from(plain))
})

test('fichier : chaque envoi a sa propre clé et son propre IV', async () => {
  const a = await sealFile(new Uint8Array([1, 2, 3]))
  const b = await sealFile(new Uint8Array([1, 2, 3]))
  assert.notEqual(a.key, b.key)
  assert.notEqual(a.iv, b.iv)
})

test('fichier : un blob altéré, une mauvaise clé ou un mauvais IV sont refusés', async () => {
  const { cipher, key, iv } = await sealFile(new TextEncoder().encode('abcdef'))
  const bad = new Uint8Array(cipher); bad[0] ^= 1
  await assert.rejects(openFile(bad, key, iv), 'octet modifié')
  await assert.rejects(openFile(cipher.slice(0, cipher.length - 1), key, iv), 'blob tronqué')
  const other = await sealFile(new Uint8Array([9]))
  await assert.rejects(openFile(cipher, other.key, iv), 'autre clé')
  await assert.rejects(openFile(cipher, key, other.iv), 'autre IV')
  await assert.rejects(openFile(cipher, 'pas-une-cle', iv), 'clé mal formée')
})

test('message : sans pièce jointe, le texte est inchangé (format des messages existants)', () => {
  assert.equal(packMessage('Bonjour', []), 'Bonjour')
  assert.deepEqual(unpackMessage('Bonjour'), { text: 'Bonjour', atts: [] })
  assert.deepEqual(unpackMessage(''), { text: '', atts: [] })
})

test('message : texte + pièces jointes font l\'aller-retour', async () => {
  const a = await att()
  const v = await att({ id: 'aaaaaaaa-1234-4abc-9def-001122334455', kind: 'audio', name: 'vocal.webm', mime: 'audio/webm', width: null, height: null, durationMs: 4200, waveform: [10, 20, 30, 40, 50] })
  const packed = packMessage('Voilà 🙂', [a, v])
  assert.ok(packed.startsWith(SEALED_MARK))
  const out = unpackMessage(packed)
  assert.equal(out.text, 'Voilà 🙂')
  assert.deepEqual(out.atts, [a, v])
})

test('message : un vocal sans texte est valide', async () => {
  const out = unpackMessage(packMessage('', [await att({ kind: 'audio', mime: 'audio/webm', width: null, height: null, durationMs: 1000 })]))
  assert.equal(out.text, '')
  assert.equal(out.atts.length, 1)
})

test('message : une charge mal formée ne lève jamais et n\'affiche pas de JSON brut', () => {
  assert.deepEqual(unpackMessage(SEALED_MARK + '{pas du json'), { text: '', atts: [] })
  assert.deepEqual(unpackMessage(SEALED_MARK + 'null'), { text: '', atts: [] })
  assert.deepEqual(unpackMessage(SEALED_MARK + '"x"'), { text: '', atts: [] })
  assert.deepEqual(unpackMessage(SEALED_MARK + JSON.stringify({ t: 42, a: 'x' })), { text: '', atts: [] })
})

test('message : chaque champ de pièce jointe est validé', async () => {
  const good = await att()
  const reject = (over) => unpackMessage(SEALED_MARK + JSON.stringify({ t: '', a: [{ ...good, ...over }] })).atts
  assert.equal(reject({ id: 'pas-un-uuid' }).length, 0)
  assert.equal(reject({ id: `${ID}/../x` }).length, 0)
  assert.equal(reject({ key: 'court' }).length, 0)
  assert.equal(reject({ iv: 'court' }).length, 0)
  assert.equal(reject({ key: undefined }).length, 0)
  // valeurs hors bornes : nettoyées, pas propagées
  const w = reject({ width: -5, height: 1e9, size: -1, name: '   ' })[0]
  assert.equal(w.width, null); assert.equal(w.height, null); assert.equal(w.size, 0); assert.equal(w.name, 'fichier')
  assert.equal(reject({ name: 'x'.repeat(500) })[0].name.length, 120)
  assert.equal(reject({ kind: 'video' })[0].kind, 'file', 'genre inconnu → fichier')
  assert.equal(reject({ kind: 'image', waveform: [1, 2, 3, 4] })[0].waveform, null, 'forme d\'onde seulement pour l\'audio')
  assert.equal(unpackMessage(SEALED_MARK + JSON.stringify({ t: '', a: [null, 3, 'x', good] })).atts.length, 1, 'éléments invalides ignorés')
})

test('message : au plus MAX_SEALED_ATTS pièces jointes', async () => {
  const a = await att()
  const out = unpackMessage(SEALED_MARK + JSON.stringify({ t: '', a: Array.from({ length: MAX_SEALED_ATTS + 5 }, () => a) }))
  assert.equal(out.atts.length, MAX_SEALED_ATTS)
})

test('types rendus : liste sûre, tout le reste devient un téléchargement', () => {
  for (const m of ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'audio/webm', 'audio/ogg', 'audio/mp4', 'application/pdf', 'text/plain']) assert.equal(safeMime(m), m)
  assert.equal(safeMime('audio/webm;codecs=opus'), 'audio/webm', 'paramètres ignorés (MediaRecorder)')
  assert.equal(safeMime('IMAGE/PNG'), 'image/png')
  // même origine que l'application : ces types exécuteraient du code
  for (const m of ['image/svg+xml', 'text/html', 'application/xhtml+xml', 'text/javascript', 'application/javascript', 'application/xml', 'text/xml', 'video/mp4', '', 'n/importe quoi']) assert.equal(safeMime(m), 'application/octet-stream', m)
})
