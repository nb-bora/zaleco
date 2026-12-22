// Tests d'intégration : réponse à un message (citation).
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)

describe('messages : réponse à un message', () => {
  let A, B, C, org, conv, other
  const url = (c = conv) => `/api/orgs/${org}/conversations/${c}/messages`
  const send = (who, body, extra = {}, c = conv) => who.post(url(c), { clientMsgId: randomUUID(), body, ...extra })

  before(async () => {
    A = await register('rpA', run); B = await register('rpB', run); C = await register('rpC', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B); await addMember(A, org, C)
    conv = (await A.post(`/api/orgs/${org}/conversations`, { kind: 'direct', userId: B.id })).body.id
    other = (await A.post(`/api/orgs/${org}/conversations`, { kind: 'direct', userId: C.id })).body.id
  })

  test('une réponse renvoie un aperçu du message cité (auteur, extrait)', async () => {
    const first = (await send(A, 'Bonjour, on se voit à 14 h ?')).body.message
    assert.equal(first.replyTo, null)
    const r = await send(B, 'Oui, parfait', { replyTo: first.seq })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(r.body.message.replyToSeq, first.seq)
    assert.deepEqual(r.body.message.replyTo, {
      seq: first.seq, id: first.id, senderId: A.id, senderName: first.senderName, body: 'Bonjour, on se voit à 14 h ?', encrypted: false, deleted: false, attachment: null,
    })
  })

  test('la lecture de l’historique et la synchronisation par curseur portent la citation', async () => {
    const page = (await B.get(`${url()}?limit=50`)).body.messages
    const reply = page.find(m => m.body === 'Oui, parfait')
    assert.equal(reply.replyTo.body, 'Bonjour, on se voit à 14 h ?')
    const after = (await A.get(`${url()}?after=${reply.seq - 1}`)).body.messages
    assert.equal(after[0].replyTo.seq, reply.replyToSeq)
  })

  test('renvoi du même clientMsgId : même réponse, citation conservée, pas de doublon', async () => {
    const target = (await send(A, 'cible')).body.message
    const clientMsgId = randomUUID()
    const r1 = await B.post(url(), { clientMsgId, body: 'rep', replyTo: target.seq })
    const r2 = await B.post(url(), { clientMsgId, body: 'rep', replyTo: target.seq })
    assert.equal(r2.status, 200)
    assert.equal(r2.body.duplicate, true)
    assert.equal(r2.body.message.seq, r1.body.message.seq)
    assert.equal(r2.body.message.replyTo.seq, target.seq)
  })

  test('on peut répondre à une réponse (chaîne) et à son propre message', async () => {
    const m1 = (await send(A, 'un')).body.message
    const m2 = (await send(A, 'deux', { replyTo: m1.seq })).body.message
    const m3 = (await send(B, 'trois', { replyTo: m2.seq })).body.message
    assert.equal(m3.replyTo.seq, m2.seq)
    assert.equal(m3.replyTo.body, 'deux')
  })

  test('refus : message cité inexistant, futur, ou d’une autre conversation (400), valeur invalide (400)', async () => {
    const mine = (await send(A, 'ici')).body.message
    const elsewhere = (await send(A, 'ailleurs', {}, other)).body.message
    for (const replyTo of [999999, elsewhere.seq + 1000]) {
      const r = await send(B, 'x', { replyTo })
      assert.equal(r.status, 400, `replyTo ${replyTo}`)
      assert.equal(r.body.data.code, 'REPLY_TARGET_NOT_FOUND')
    }
    // le seq d'une autre conversation existe peut-être aussi ici : seul le contenu de CETTE conversation est cité
    const same = await send(B, 'y', { replyTo: elsewhere.seq })
    if (elsewhere.seq <= mine.seq) assert.equal(same.body.message.replyTo.body === 'ailleurs', false, 'jamais le contenu d’une autre conversation')
    for (const replyTo of [0, -1, 1.5, 'a']) assert.equal((await send(B, 'z', { replyTo })).status, 400, `replyTo ${replyTo}`)
  })

  test('un non-participant ne peut ni répondre ni lire (404)', async () => {
    const m = (await send(A, 'privé')).body.message
    assert.equal((await send(C, 'intrus', { replyTo: m.seq })).status, 404)
    assert.equal((await C.get(url())).status, 404)
  })

  test('aperçu d’une pièce jointe seule : type renvoyé, extrait vide', async () => {
    const up = await fetch(`${process.env.BASE_URL ?? 'http://localhost:3000'}/api/orgs/${org}/conversations/${conv}/attachments`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', origin: new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin, cookie: A.cookie, 'x-file-name': 'a.png' },
      body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
    })
    const att = await up.json()
    assert.equal(up.status, 201, JSON.stringify(att))
    const m = (await A.post(url(), { clientMsgId: randomUUID(), body: '', attachmentIds: [att.id] })).body.message
    const r = (await send(B, 'jolie photo', { replyTo: m.seq })).body.message
    assert.deepEqual({ b: r.replyTo.body, a: r.replyTo.attachment }, { b: '', a: 'image' })
  })
})
