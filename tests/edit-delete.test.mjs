// Tests d'intégration : modifier et supprimer un message (pour moi / pour tous).
import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import { BASE, addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

describe('messages : modifier et supprimer', () => {
  let A, B, C, org, conv, group, sql
  const base = (c = conv) => `/api/orgs/${org}/conversations/${c}/messages`
  const send = async (who, body, extra = {}, c = conv) => (await who.post(base(c), { clientMsgId: randomUUID(), body, ...extra })).body.message
  const edit = (who, seq, body, c = conv) => who.patch(`${base(c)}/${seq}`, { body })
  const remove = (who, seq, scope, c = conv) => who.del(`${base(c)}/${seq}${scope ? `?scope=${scope}` : ''}`)
  const asOrg = fn => sql.begin(async (tx) => { await tx`SELECT set_config('app.org_id', ${org}, true)`; return fn(tx) })
  const page = async (who, c = conv, q = '') => (await who.get(`${base(c)}?limit=100${q}`)).body

  before(async () => {
    sql = postgres(process.env.NUXT_DATABASE_URL, { max: 2 })
    A = await register('edA', run); B = await register('edB', run); C = await register('edC', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B); await addMember(A, org, C)
    conv = (await A.post(`/api/orgs/${org}/conversations`, { kind: 'direct', userId: B.id })).body.id
    group = (await A.post(`/api/orgs/${org}/conversations`, { kind: 'group', title: `Groupe ${run}`, memberIds: [B.id, C.id] })).body.id
  })
  after(() => sql.end())

  test('modifier : le texte change, « modifié » apparaît pour tous, le flux de modifications le signale', async () => {
    const m = await send(A, 'Premier jet')
    assert.equal(m.editedAt, null)
    const before = (await page(B)).rev
    const r = await edit(A, m.seq, '  Version finale  ')
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.message.body, 'Version finale')
    assert.ok(r.body.message.editedAt)
    const seenByB = (await page(B, conv, `&after=${m.seq - 1}`)).messages[0]
    assert.equal(seenByB.body, 'Version finale')
    assert.ok(seenByB.editedAt)
    const feed = await page(B, conv, `&after=${m.seq}&sinceRev=${before}`)
    assert.deepEqual(feed.changed.map(c => [c.seq, c.body]), [[m.seq, 'Version finale']])
    assert.ok(feed.rev > before)
  })

  test('modifier avec le même texte : aucun effet (pas de « modifié », pas de nouvelle révision)', async () => {
    const m = await send(A, 'Identique')
    const rev = (await page(A)).rev
    const r = await edit(A, m.seq, 'Identique')
    assert.equal(r.status, 200)
    assert.equal(r.body.message.editedAt, null)
    assert.equal((await page(A)).rev, rev)
  })

  test('modifier : refus si vide, trop long, pas l’auteur, introuvable', async () => {
    const m = await send(A, 'Cible')
    assert.equal((await edit(A, m.seq, '   ')).status, 400)
    assert.equal((await edit(A, m.seq, 'x'.repeat(8001))).status, 400)
    const other = await edit(B, m.seq, 'Piraté')
    assert.equal(other.status, 403)
    assert.equal(other.body.data?.code, 'NOT_AUTHOR')
    assert.equal((await edit(A, 999999, 'Fantôme')).status, 404)
    assert.equal((await page(A, conv, `&after=${m.seq - 1}`)).messages[0].body, 'Cible')
  })

  test('modifier : un non-participant n’a même pas connaissance du message (404)', async () => {
    const m = await send(A, 'Privé')
    assert.equal((await edit(C, m.seq, 'Je m’invite')).status, 404)
    assert.equal((await remove(C, m.seq, 'me')).status, 404)
  })

  test('modifier : délai dépassé (15 min) refusé ; juste dans le délai accepté', async () => {
    const m = await send(A, 'Vieux message')
    await asOrg(tx => tx`UPDATE messages SET created_at = now() - interval '16 minutes' WHERE conversation_id = ${conv} AND seq = ${m.seq}`)
    const late = await edit(A, m.seq, 'Trop tard')
    assert.equal(late.status, 403)
    assert.equal(late.body.data?.code, 'EDIT_WINDOW_EXPIRED')
    const n = await send(A, 'Presque')
    await asOrg(tx => tx`UPDATE messages SET created_at = now() - interval '14 minutes' WHERE conversation_id = ${conv} AND seq = ${n.seq}`)
    assert.equal((await edit(A, n.seq, 'Dans les temps')).status, 200)
  })

  test('modifier : impossible dans une conversation chiffrée de bout en bout', async () => {
    const m = await send(A, 'Avant chiffrement')
    await asOrg(tx => tx`UPDATE conversations SET e2ee = true WHERE id = ${conv}`)
    try {
      const r = await edit(A, m.seq, 'Après')
      assert.equal(r.status, 409)
      assert.equal(r.body.data?.code, 'E2EE_EDIT_UNSUPPORTED')
    } finally {
      await asOrg(tx => tx`UPDATE conversations SET e2ee = false WHERE id = ${conv}`)
    }
  })

  test('supprimer pour tous : pierre tombale (texte, pièces jointes et réactions effacés), visible de chacun', async () => {
    const up = await fetch(`${BASE}/api/orgs/${org}/conversations/${conv}/attachments`, {
      method: 'POST', body: PNG,
      headers: { 'content-type': 'image/png', origin: new URL(BASE).origin, cookie: A.cookie, 'x-file-name': 'p.png' },
    })
    const att = await up.json()
    assert.equal(up.status, 201, JSON.stringify(att))
    const m = await send(A, 'À effacer', { attachmentIds: [att.id] })
    assert.equal(m.attachments.length, 1)
    await B.put(`${base()}/${m.seq}/reaction`, { emoji: '👍' })
    const reply = await send(B, 'Je cite', { replyTo: m.seq })
    assert.equal(reply.replyTo.deleted, false)

    const rev = (await page(B)).rev
    const r = await remove(A, m.seq, 'all')
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.ok(r.body.message.deletedAt)
    assert.equal(r.body.message.body, '')
    assert.deepEqual(r.body.message.attachments, [])
    assert.deepEqual(r.body.message.reactions, [])

    const asB = (await page(B, conv, `&after=${m.seq - 1}`)).messages
    assert.equal(asB[0].seq, m.seq)
    assert.ok(asB[0].deletedAt)
    assert.equal(asB[0].body, '')
    assert.equal(asB[1].replyTo.deleted, true, 'la citation indique que l’original est supprimé')
    assert.equal(asB[1].replyTo.body, '')
    const feed = await page(B, conv, `&after=${asB.at(-1).seq}&sinceRev=${rev}`)
    assert.ok(feed.changed.some(c => c.seq === m.seq && c.deletedAt))

    const file = await fetch(`${BASE}/api/orgs/${org}/conversations/${conv}/attachments/${att.id}`, { headers: { cookie: B.cookie } })
    assert.equal(file.status, 404, 'le fichier est réellement effacé')
    const rows = await asOrg(tx => tx`SELECT (SELECT count(*)::int FROM attachments WHERE message_seq = ${m.seq} AND conversation_id = ${conv}) AS a,
                                             (SELECT count(*)::int FROM message_reactions WHERE message_seq = ${m.seq} AND conversation_id = ${conv}) AS r`)
    assert.deepEqual([rows[0].a, rows[0].r], [0, 0])
  })

  test('supprimer pour tous : réservé à l’auteur ; idempotent ; on ne peut plus ni modifier ni réagir', async () => {
    const m = await send(A, 'Éphémère')
    const notMine = await remove(B, m.seq, 'all')
    assert.equal(notMine.status, 403)
    assert.equal(notMine.body.data?.code, 'NOT_AUTHOR')
    assert.equal((await remove(A, m.seq, 'all')).status, 200)
    const rev = (await page(A)).rev
    const again = await remove(A, m.seq, 'all')
    assert.equal(again.status, 200)
    assert.equal((await page(A)).rev, rev, 'rien ne change au second appel')
    const e = await edit(A, m.seq, 'Ressuscité')
    assert.equal(e.status, 409)
    assert.equal(e.body.data?.code, 'MESSAGE_DELETED')
  })

  test('supprimer pour moi : disparaît de mon fil seulement, signalé à mes autres appareils', async () => {
    const m = await send(A, 'Pour moi seul')
    const rev = (await page(B)).rev
    const r = await remove(B, m.seq, 'me')
    assert.equal(r.status, 200)
    assert.deepEqual(r.body, { seq: m.seq, hidden: true })
    const mine = await page(B, conv, `&after=${m.seq - 1}`)
    assert.ok(!mine.messages.some(x => x.seq === m.seq), 'masqué dans mon fil')
    assert.ok((await page(B)).messages.every(x => x.seq !== m.seq), 'masqué aussi dans le chargement initial')
    const feed = await page(B, conv, `&after=${m.seq}&sinceRev=${rev}`)
    assert.ok(feed.changed.some(c => c.seq === m.seq && c.hidden === true))
    const others = await page(A, conv, `&after=${m.seq - 1}`)
    assert.equal(others.messages[0].seq, m.seq)
    assert.equal(others.messages[0].body, 'Pour moi seul')
    assert.equal(others.messages[0].hidden, false)
    const rev2 = (await page(B)).rev
    assert.equal((await remove(B, m.seq, 'me')).status, 200)
    assert.equal((await page(B)).rev, rev2, 'idempotent')
  })

  test('supprimer pour moi un message d’autrui (groupe) : possible ; pour tous refusé', async () => {
    const m = await send(A, 'Annonce', {}, group)
    assert.equal((await remove(C, m.seq, 'all', group)).status, 403)
    assert.equal((await remove(C, m.seq, 'me', group)).status, 200)
    assert.ok((await page(B, group)).messages.some(x => x.seq === m.seq), 'B le voit toujours')
    assert.ok(!(await page(C, group)).messages.some(x => x.seq === m.seq))
  })

  test('la liste des conversations indique que le dernier message est supprimé', async () => {
    const m = await send(A, 'Dernier mot', {}, group)
    const row = async who => (await who.get(`/api/orgs/${org}/conversations`)).body.find(c => c.id === group)
    assert.equal((await row(B)).last.deleted, false)
    await remove(A, m.seq, 'all', group)
    const last = (await row(B)).last
    assert.equal(last.deleted, true)
    assert.equal(last.body, '')
  })

  test('paramètre scope invalide et numéro de message invalide : 400', async () => {
    const m = await send(A, 'Validation')
    assert.equal((await remove(A, m.seq, 'everyone')).status, 400)
    assert.equal((await A.del(`${base()}/abc`)).status, 400)
    assert.equal((await A.patch(`${base()}/0`, { body: 'x' })).status, 400)
  })
})
