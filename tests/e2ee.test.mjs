// Tests du moteur E2EE : deux appareils (Alice, Bob) et un « serveur » en mémoire qui ne voit que du chiffré.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Olm from '@matrix-org/olm'
import { E2eeEngine, E2eeError, deviceSignedText, keySignedText } from '../app/utils/e2ee/engine.ts'
import { verifyEd25519 } from '../server/utils/e2ee.ts'

await Olm.init()

function fakeServer() {
  const devices = new Map() // deviceId -> { userId, identityKey, signingKey, otks: [] }
  let n = 0
  return {
    devices,
    backendFor(userId) {
      return {
        async registerDevice(b) {
          assert.ok(verifyEd25519(b.signingKey, deviceSignedText(b.identityKey), b.selfSignature), 'auto-signature de l\'appareil')
          for (const k of b.oneTimeKeys) assert.ok(verifyEd25519(b.signingKey, keySignedText(k.key), k.signature), 'signature de clé à usage unique')
          const deviceId = `dev-${++n}`
          devices.set(deviceId, { userId, identityKey: b.identityKey, signingKey: b.signingKey, otks: [...b.oneTimeKeys] })
          return { deviceId }
        },
        async deviceStatus(id) { const d = devices.get(id); return d ? { remaining: d.otks.length } : null },
        async uploadKeys(id, keys) { const d = devices.get(id); d.otks.push(...keys); return { remaining: d.otks.length } },
        async conversationDevices() { return [...devices].map(([deviceId, d]) => ({ userId: d.userId, deviceId, identityKey: d.identityKey, signingKey: d.signingKey })) },
        async claimKey(id) {
          const d = devices.get(id)
          const key = d.otks.shift()
          if (!key) throw new E2eeError('NO_ONE_TIME_KEY', 'plus de clé')
          return { deviceId: id, identityKey: d.identityKey, signingKey: d.signingKey, key }
        },
      }
    },
  }
}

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

async function pair() {
  const srv = fakeServer()
  const alice = await E2eeEngine.create(Olm, srv.backendFor('alice'), memStore(), 'alice')
  const bob = await E2eeEngine.create(Olm, srv.backendFor('bob'), memStore(), 'bob')
  return { srv, alice, bob }
}
const msg = (id, envelope) => ({ clientMsgId: id, envelope })

test('aller-retour : Bob lit ce qu\'Alice envoie, et inversement', async () => {
  const { alice, bob } = await pair()
  const e1 = await alice.encrypt('c1', 'm1', 'Bonjour Bob')
  assert.equal(await bob.decrypt('c1', msg('m1', e1)), 'Bonjour Bob')
  const e2 = await bob.encrypt('c1', 'm2', 'Salut Alice')
  assert.equal(await alice.decrypt('c1', msg('m2', e2)), 'Salut Alice')
  const e3 = await alice.encrypt('c1', 'm3', 'Ça va ?')
  assert.equal(await bob.decrypt('c1', msg('m3', e3)), 'Ça va ?')
})

test('le serveur ne voit jamais le texte clair', async () => {
  const { alice } = await pair()
  const e = await alice.encrypt('c1', 'm1', 'secret-très-particulier')
  assert.ok(!JSON.stringify(e).includes('secret'))
})

test('plusieurs messages d\'ouverture de session d\'affilée (Bob n\'a pas encore répondu)', async () => {
  const { alice, bob } = await pair()
  const a = await alice.encrypt('c1', 'm1', 'un')
  const b = await alice.encrypt('c1', 'm2', 'deux')
  const c = await alice.encrypt('c1', 'm3', 'trois')
  assert.equal(await bob.decrypt('c1', msg('m1', a)), 'un')
  assert.equal(await bob.decrypt('c1', msg('m2', b)), 'deux')
  assert.equal(await bob.decrypt('c1', msg('m3', c)), 'trois')
})

test('messages reçus dans le désordre', async () => {
  const { alice, bob } = await pair()
  const first = await alice.encrypt('c1', 'm1', 'premier')
  await bob.decrypt('c1', msg('m1', first))
  const r = await bob.encrypt('c1', 'r1', 'réponse')
  await alice.decrypt('c1', msg('r1', r))
  const x = await alice.encrypt('c1', 'm2', 'deuxième')
  const y = await alice.encrypt('c1', 'm3', 'troisième')
  assert.equal(await bob.decrypt('c1', msg('m3', y)), 'troisième')
  assert.equal(await bob.decrypt('c1', msg('m2', x)), 'deuxième')
})

test('nos propres messages restent lisibles (cache local) et un rejeu ne casse rien', async () => {
  const { alice, bob } = await pair()
  const e = await alice.encrypt('c1', 'm1', 'mon message')
  assert.equal(await alice.decrypt('c1', msg('m1', e)), 'mon message')
  assert.equal(await bob.decrypt('c1', msg('m1', e)), 'mon message')
  assert.equal(await bob.decrypt('c1', msg('m1', e)), 'mon message') // 2e lecture : depuis le cache
})

test('un chiffré recopié dans une autre conversation est refusé', async () => {
  const { alice, bob } = await pair()
  const e = await alice.encrypt('c1', 'm1', 'pour c1')
  assert.equal(await bob.decrypt('c2', msg('m1-bis', e)), null)
})

test('un message altéré est illisible, sans exception', async () => {
  const { alice, bob } = await pair()
  const e = await alice.encrypt('c1', 'm1', 'intact')
  const dev = Object.keys(e.ct)[0]
  const tampered = structuredClone(e)
  const b = tampered.ct[dev].b
  tampered.ct[dev].b = b.slice(0, -4) + (b.endsWith('AAAA') ? 'BBBB' : 'AAAA')
  assert.equal(await bob.decrypt('c1', msg('m1', tampered)), null)
})

test('l\'état survit à un redémarrage (compte et sessions restaurés)', async () => {
  const srv = fakeServer()
  const aliceStore = memStore()
  const bobStore = memStore()
  let alice = await E2eeEngine.create(Olm, srv.backendFor('alice'), aliceStore, 'alice')
  let bob = await E2eeEngine.create(Olm, srv.backendFor('bob'), bobStore, 'bob')
  const e1 = await alice.encrypt('c1', 'm1', 'avant')
  assert.equal(await bob.decrypt('c1', msg('m1', e1)), 'avant')
  const idBefore = alice.deviceId
  alice = await E2eeEngine.create(Olm, srv.backendFor('alice'), aliceStore, 'alice')
  bob = await E2eeEngine.create(Olm, srv.backendFor('bob'), bobStore, 'bob')
  assert.equal(alice.deviceId, idBefore)
  const e2 = await bob.encrypt('c1', 'm2', 'après')
  assert.equal(await alice.decrypt('c1', msg('m2', e2)), 'après')
})

test('sans appareil chez l\'interlocuteur, l\'envoi est refusé', async () => {
  const srv = fakeServer()
  const alice = await E2eeEngine.create(Olm, srv.backendFor('alice'), memStore(), 'alice')
  await assert.rejects(alice.encrypt('c1', 'm1', 'x'), (e) => e.code === 'NO_PEER_DEVICE')
})

test('clé à usage unique falsifiée par le serveur : refusée', async () => {
  const srv = fakeServer()
  const alice = await E2eeEngine.create(Olm, srv.backendFor('alice'), memStore(), 'alice')
  await E2eeEngine.create(Olm, srv.backendFor('bob'), memStore(), 'bob')
  const evil = new Olm.Account(); evil.create(); evil.generate_one_time_keys(1)
  const evilKey = Object.values(JSON.parse(evil.one_time_keys()).curve25519)[0]
  const bobDev = [...srv.devices.values()].find(d => d.userId === 'bob')
  bobDev.otks = [{ id: 'x', key: evilKey, signature: evil.sign(keySignedText(evilKey)) }] // signée par une autre clé
  await assert.rejects(alice.encrypt('c1', 'm1', 'x'), (e) => e.code === 'BAD_KEY_SIGNATURE')
})

test('60 messages échangés : le ratchet tient', async () => {
  const { alice, bob } = await pair()
  for (let i = 0; i < 60; i++) {
    const e = await alice.encrypt('c1', `a${i}`, `msg ${i}`)
    assert.equal(await bob.decrypt('c1', msg(`a${i}`, e)), `msg ${i}`)
    if (i % 5 === 0) {
      const r = await bob.encrypt('c1', `b${i}`, `rep ${i}`)
      assert.equal(await alice.decrypt('c1', msg(`b${i}`, r)), `rep ${i}`)
    }
  }
})
