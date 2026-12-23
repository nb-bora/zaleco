// Tests d'intégration : pièces jointes dans une conversation chiffrée de bout en bout.
// Deux utilisateurs avec un vrai moteur E2EE (appareils enregistrés auprès du serveur), puis envoi et lecture de fichiers chiffrés.
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import Olm from '@matrix-org/olm'
import { BASE, addMember, register } from './lib/zaleko-client.mjs'
import { E2eeEngine, E2eeError } from '../app/utils/e2ee/engine.ts'
import { sealFile, openFile, packMessage, unpackMessage } from '../shared/utils/e2ee-files.ts'

await Olm.init()
const run = Date.now().toString(36)

function memStore() {
  let state = null
  const plain = new Map()
  return {
    async load() { return state && structuredClone(state) },
    async save(s) { state = structuredClone(s) },
    async getPlain(k) { return plain.get(k) },
    async putPlain(k, t) { plain.set(k, t) },
  }
}
/** Moteur E2EE d'un client de test, branché sur les vraies routes du serveur. */
function engineFor(c, org) {
  const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${r.text}`); return r.body }
  return E2eeEngine.create(Olm, {
    registerDevice: async b => ok(await c.post('/api/e2ee/devices', b)),
    deviceStatus: async (id) => { const r = await c.get(`/api/e2ee/devices/${id}`); return r.status === 404 ? null : ok(r) },
    uploadKeys: async (id, oneTimeKeys) => ok(await c.post(`/api/e2ee/devices/${id}/keys`, { oneTimeKeys })),
    conversationDevices: async convId => ok(await c.get(`/api/orgs/${org}/conversations/${convId}/devices`)),
    claimKey: async (deviceId) => {
      const r = await c.post('/api/e2ee/keys/claim', { deviceId })
      if (r.status >= 300) throw new E2eeError('NO_ONE_TIME_KEY', r.text)
      return r.body
    },
  }, memStore(), c.id)
}

/** Envoi binaire brut, comme le navigateur (le client de test ne parle que JSON). */
async function upload(c, org, conv, bytes, headers = {}) {
  const res = await fetch(`${BASE}/api/orgs/${org}/conversations/${conv}/attachments`, {
    method: 'POST', body: bytes,
    headers: { origin: new URL(BASE).origin, cookie: c.cookie, 'user-agent': 'zaleko-tests', 'content-type': 'application/octet-stream', ...headers },
  })
  const text = await res.text()
  let body; try { body = JSON.parse(text) } catch { body = text }
  return { status: res.status, body }
}
async function download(c, org, conv, id) {
  const res = await fetch(`${BASE}/api/orgs/${org}/conversations/${conv}/attachments/${id}`, { headers: { origin: new URL(BASE).origin, cookie: c.cookie } })
  return { status: res.status, type: res.headers.get('content-type'), bytes: new Uint8Array(await res.arrayBuffer()) }
}

describe('pièces jointes chiffrées de bout en bout', () => {
  let A, B, C, org, eA, eB, conv, clear
  const msgUrl = (cv = conv) => `/api/orgs/${org}/conversations/${cv}/messages`
  const PHOTO = new Uint8Array(Array.from({ length: 3000 }, (_, i) => (i * 7) % 256))

  before(async () => {
    A = await register('eaA', run); B = await register('eaB', run); C = await register('eaC', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B); await addMember(A, org, C)
    eA = await engineFor(A, org); eB = await engineFor(B, org) // C n'a pas d'appareil
    conv = (await A.post(`/api/orgs/${org}/conversations`, { kind: 'direct', userId: B.id })).body.id
    clear = (await A.post(`/api/orgs/${org}/conversations`, { kind: 'direct', userId: C.id })).body.id
  })

  test('la conversation avec deux appareils est chiffrée, l\'autre non', async () => {
    const list = (await A.get(`/api/orgs/${org}/conversations`)).body
    const items = list.conversations ?? list
    assert.equal(items.find(c => c.id === conv).e2ee, true)
    assert.equal(items.find(c => c.id === clear).e2ee, false)
  })

  test('un fichier en clair est refusé dans une conversation chiffrée (E2EE_REQUIRED)', async () => {
    const r = await upload(A, org, conv, new TextEncoder().encode('secret'), { 'content-type': 'text/plain', 'x-file-name': 'secret.txt' })
    assert.equal(r.status, 400, JSON.stringify(r.body))
    assert.equal(r.body.data?.code ?? r.body.data?.data?.code, 'E2EE_REQUIRED')
  })

  test('un blob chiffré est refusé dans une conversation ordinaire (NOT_E2EE) ; un fichier en clair y passe toujours', async () => {
    const sealed = await sealFile(PHOTO)
    const r = await upload(A, org, clear, sealed.cipher, { 'x-encrypted': '1' })
    assert.equal(r.status, 400, JSON.stringify(r.body))
    assert.equal(r.body.data?.code ?? r.body.data?.data?.code, 'NOT_E2EE')
    const plain = await upload(A, org, clear, new TextEncoder().encode('bonjour'), { 'content-type': 'text/plain', 'x-file-name': 'note.txt' })
    assert.equal(plain.status, 201, JSON.stringify(plain.body))
    assert.equal(plain.body.name, 'note.txt')
  })

  test('un « blob chiffré » trop court est refusé', async () => {
    const r = await upload(A, org, conv, new Uint8Array(10), { 'x-encrypted': '1' })
    assert.equal(r.status, 400, JSON.stringify(r.body))
  })

  test('aller-retour complet : A envoie photo + texte, B les lit ; le serveur ne voit ni nom ni type ni contenu', async () => {
    const sealed = await sealFile(PHOTO)
    const up = await upload(A, org, conv, sealed.cipher, { 'x-encrypted': '1', 'x-file-name': 'ne-doit-pas-etre-lu.png', 'x-width': '640', 'x-height': '480' })
    assert.equal(up.status, 201, JSON.stringify(up.body))
    assert.equal(up.body.name, 'fichier-chiffre', 'le nom envoyé en en-tête est ignoré')
    assert.equal(up.body.kind, 'file'); assert.equal(up.body.mime, 'application/octet-stream')
    assert.equal(up.body.width ?? null, null)

    const clientMsgId = randomUUID()
    const meta = { id: up.body.id, kind: 'image', name: 'chat.png', mime: 'image/png', size: PHOTO.length, width: 640, height: 480, durationMs: null, waveform: null, key: sealed.key, iv: sealed.iv }
    const envelope = await eA.encrypt(conv, clientMsgId, packMessage('Regarde ça', [meta]))
    const sent = await A.post(msgUrl(), { clientMsgId, ciphertext: envelope, attachmentIds: [up.body.id] })
    assert.equal(sent.status, 201, JSON.stringify(sent.body))
    assert.equal(sent.body.message.attachments.length, 1, 'le fichier est lié au message')
    assert.equal(sent.body.message.body ?? '', '', 'aucun texte en clair côté serveur')
    assert.ok(!JSON.stringify(sent.body).includes('chat.png') && !JSON.stringify(sent.body).includes('Regarde'))

    // B lit
    const page = (await B.get(msgUrl())).body.messages
    const m = page.find(x => x.clientMsgId === clientMsgId)
    assert.ok(m)
    const plain = await eB.decrypt(conv, { clientMsgId, envelope: m.ciphertext })
    const { text, atts } = unpackMessage(plain)
    assert.equal(text, 'Regarde ça')
    assert.equal(atts.length, 1)
    assert.equal(atts[0].id, m.attachments[0].id, 'l\'id du message chiffré correspond à celui du serveur')
    const dl = await download(B, org, conv, atts[0].id)
    assert.equal(dl.status, 200)
    assert.ok(!Buffer.from(dl.bytes).includes(Buffer.from(PHOTO.subarray(0, 64))), 'le serveur ne sert que du chiffré')
    assert.deepEqual(Buffer.from(await openFile(dl.bytes, atts[0].key, atts[0].iv)), Buffer.from(PHOTO))
  })

  test('un vocal sans texte part et se relit', async () => {
    const voice = new TextEncoder().encode('faux-audio-webm '.repeat(40))
    const sealed = await sealFile(voice)
    const up = await upload(A, org, conv, sealed.cipher, { 'x-encrypted': '1' })
    assert.equal(up.status, 201, JSON.stringify(up.body))
    const clientMsgId = randomUUID()
    const meta = { id: up.body.id, kind: 'audio', name: 'vocal.webm', mime: 'audio/webm', size: voice.length, width: null, height: null, durationMs: 3200, waveform: [10, 40, 80, 40, 10], key: sealed.key, iv: sealed.iv }
    const sent = await A.post(msgUrl(), { clientMsgId, ciphertext: await eA.encrypt(conv, clientMsgId, packMessage('', [meta])), attachmentIds: [up.body.id] })
    assert.equal(sent.status, 201, JSON.stringify(sent.body))
    const m = (await B.get(msgUrl())).body.messages.find(x => x.clientMsgId === clientMsgId)
    const { text, atts } = unpackMessage(await eB.decrypt(conv, { clientMsgId, envelope: m.ciphertext }))
    assert.equal(text, ''); assert.equal(atts[0].durationMs, 3200)
  })

  test('un message chiffré avec du texte en clair est toujours refusé', async () => {
    const clientMsgId = randomUUID()
    const r = await A.post(msgUrl(), { clientMsgId, body: 'en clair', ciphertext: await eA.encrypt(conv, clientMsgId, 'x') })
    assert.equal(r.status, 400, JSON.stringify(r.body))
    const r2 = await A.post(msgUrl(), { clientMsgId: randomUUID(), body: 'en clair' })
    assert.equal(r2.status, 400)
  })

  test('un tiers qui n\'est pas dans la conversation ne peut ni lire ni lier le fichier', async () => {
    const sealed = await sealFile(PHOTO)
    const up = await upload(A, org, conv, sealed.cipher, { 'x-encrypted': '1' })
    assert.equal(up.status, 201)
    const dl = await download(C, org, conv, up.body.id)
    assert.ok(dl.status === 403 || dl.status === 404, `statut ${dl.status}`)
    // B ne peut pas rattacher à son message un fichier téléversé par A
    const clientMsgId = randomUUID()
    const r = await B.post(msgUrl(), { clientMsgId, ciphertext: await eB.encrypt(conv, clientMsgId, 'x'), attachmentIds: [up.body.id] })
    if (r.status === 201) assert.equal(r.body.message.attachments.length, 0, 'fichier d\'un autre : non lié')
  })
})
