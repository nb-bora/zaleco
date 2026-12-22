// Tests d'intégration : messages épinglés.
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)

describe('messages : épingler', () => {
  let A, B, C, org, conv
  const url = (c = conv) => `/api/orgs/${org}/conversations/${c}/messages`
  const send = async (who, body, c = conv) => (await who.post(url(c), { clientMsgId: randomUUID(), body })).body.message
  const pin = (who, seq, c = conv) => who.put(`${url(c)}/${seq}/pin`)
  const unpin = (who, seq, c = conv) => who.del(`${url(c)}/${seq}/pin`)
  const pinsOf = async (who, c = conv) => (await who.get(`${url(c)}?limit=1`)).body.pins

  before(async () => {
    A = await register('pnA', run); B = await register('pnB', run); C = await register('pnC', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B); await addMember(A, org, C)
  })
  const fresh = async () => (await A.post(`/api/orgs/${org}/conversations`, { kind: 'group', title: `G ${randomUUID().slice(0, 6)}`, memberIds: [B.id, C.id] })).body.id

  test('aucun épinglé au départ ; épingler : visible de tous, avec aperçu et auteur du message', async () => {
    conv = await fresh()
    assert.deepEqual(await pinsOf(A), [])
    const m = await send(A, 'Adresse : 12 rue des Lilas')
    const r = await pin(B, m.seq)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.pins.length, 1)
    for (const who of [A, B, C]) {
      const [p] = await pinsOf(who)
      assert.equal(p.seq, m.seq)
      assert.equal(p.body, 'Adresse : 12 rue des Lilas')
      assert.equal(p.senderId, A.id)
      assert.equal(p.pinnedBy, B.id)
    }
  })

  test('les épinglés accompagnent aussi la synchronisation par curseur (after=)', async () => {
    const m = (await pinsOf(A))[0]
    const page = (await C.get(`${url()}?after=${m.seq + 100}&sinceRev=0`)).body
    assert.deepEqual(page.messages, [])
    assert.equal(page.pins[0].seq, m.seq)
  })

  test('épingler deux fois : sans effet (idempotent) ; détacher ; détacher sans l’être : sans effet', async () => {
    conv = await fresh()
    const m = await send(A, 'Idem')
    await pin(A, m.seq)
    const first = (await pinsOf(A))[0].pinnedAt
    assert.equal((await pin(B, m.seq)).status, 200)
    const [again] = await pinsOf(A)
    assert.equal(again.pinnedAt, first, 'la date d’épinglage ne bouge pas')
    assert.equal((await unpin(C, m.seq)).status, 200)
    assert.deepEqual(await pinsOf(A), [])
    assert.equal((await unpin(C, m.seq)).status, 200)
  })

  test('trois épinglés au plus : le quatrième est refusé (409) jusqu’à ce qu’on en détache un', async () => {
    conv = await fresh()
    const ms = []
    for (let i = 0; i < 4; i++) ms.push(await send(A, `Message ${i}`))
    for (const m of ms.slice(0, 3)) assert.equal((await pin(A, m.seq)).status, 200)
    const over = await pin(A, ms[3].seq)
    assert.equal(over.status, 409)
    assert.equal(over.body.data?.code, 'TOO_MANY_PINS')
    assert.equal((await unpin(B, ms[0].seq)).status, 200)
    assert.equal((await pin(A, ms[3].seq)).status, 200)
    assert.deepEqual((await pinsOf(A)).map(p => p.seq), [ms[3].seq, ms[2].seq, ms[1].seq], 'le plus récemment épinglé d’abord')
  })

  test('supprimer un message pour tous le détache ; un message supprimé ne peut pas être épinglé', async () => {
    conv = await fresh()
    const m = await send(A, 'Provisoire')
    await pin(B, m.seq)
    assert.equal((await A.del(`${url()}/${m.seq}?scope=all`)).status, 200)
    assert.deepEqual(await pinsOf(B), [])
    const r = await pin(B, m.seq)
    assert.equal(r.status, 409)
    assert.equal(r.body.data?.code, 'MESSAGE_DELETED')
  })

  test('un épinglé que j’ai supprimé « pour moi » n’apparaît plus chez moi, mais reste pour les autres', async () => {
    conv = await fresh()
    const m = await send(A, 'À moitié caché')
    await pin(A, m.seq)
    await C.del(`${url()}/${m.seq}?scope=me`)
    assert.deepEqual(await pinsOf(C), [])
    assert.equal((await pinsOf(B)).length, 1)
  })

  test('404 : message inexistant ou non-participant ; 400 : numéro invalide', async () => {
    conv = await fresh()
    const D = await register('pnD', run); await addMember(A, org, D)
    const m = await send(A, 'Privé')
    assert.equal((await pin(A, 999999)).status, 404)
    assert.equal((await unpin(A, 999999)).status, 404)
    assert.equal((await pin(D, m.seq)).status, 404)
    assert.equal((await unpin(D, m.seq)).status, 404)
    assert.equal((await A.put(`${url()}/abc/pin`)).status, 400)
  })

  test('épingler ne change pas le message lui-même (texte, révision de lecture)', async () => {
    conv = await fresh()
    const m = await send(A, 'Intact')
    await pin(A, m.seq)
    const got = (await B.get(`${url()}?after=${m.seq - 1}`)).body.messages[0]
    assert.equal(got.body, 'Intact')
    assert.equal(got.editedAt, null)
  })
})
