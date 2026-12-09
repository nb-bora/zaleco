// Tests d'intégration : sondages, questions-réponses, présence et rapport, réglages de l'hôte (migration 012).
// Serveur réel (BASE_URL) + base réelle (NUXT_DATABASE_URL, rôle applicatif soumis à la RLS).
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import postgres from 'postgres'
import { BASE, LOCAL_IPS, addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
const sql = postgres(process.env.NUXT_DATABASE_URL, { max: 2, prepare: false, onnotice: () => {} })
const inOrg = fn => sql.begin(async (tx) => { await tx`SELECT set_config('app.org_id', ${org}, true)`; return fn(tx) })
const jwtVideo = t => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()).video

let HOST, A, B, C, org, call
const base = () => `/api/orgs/${org}/calls/${call.id}`
const live = c => c.get(`${base()}/live`).then(r => r.body)
const tokenOf = c => c.post(`/api/orgs/${org}/calls/${call.code}/token`)

before(async () => {
  await sql`DELETE FROM auth_attempts WHERE kind = 'register' AND ip = ANY(${LOCAL_IPS})`
  HOST = await register('hote', run); A = await register('ahmed', run); B = await register('bella', run); C = await register('celine', run)
  org = (await HOST.post('/api/orgs', { name: `Interactif ${run}` })).body.id
  await addMember(HOST, org, A); await addMember(HOST, org, B); await addMember(HOST, org, C)
  call = (await HOST.post(`/api/orgs/${org}/calls`, { title: 'Assemblée' })).body
  assert.ok(call.id, 'réunion créée')
})
after(async () => {
  await sql`DELETE FROM auth_attempts WHERE email LIKE '%@test.zaleko.local' OR (kind = 'register' AND ip = ANY(${LOCAL_IPS}))`
  await sql.end()
})

describe('sondages', () => {
  test("l'organisateur lance un sondage, les membres votent, le vote est modifiable", async () => {
    const r = await HOST.post(`${base()}/polls`, { question: 'Quel jour ?', options: ['Lundi', 'Mardi', 'Mercredi'] })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal((await A.post(`${base()}/polls/${r.body.id}/vote`, { position: 1 })).status, 403, 'pas encore admis : vote refusé')
    assert.equal((await tokenOf(A)).status, 200)
    assert.equal((await A.post(`${base()}/polls/${r.body.id}/vote`, { position: 1 })).status, 200)
    assert.equal((await B.post(`${base()}/polls/${r.body.id}/vote`, { position: 2 })).status, 403, 'B non admis')
    await tokenOf(B)
    assert.equal((await B.post(`${base()}/polls/${r.body.id}/vote`, { position: 2 })).status, 200)
    assert.equal((await A.post(`${base()}/polls/${r.body.id}/vote`, { position: 0 })).status, 200, 'vote modifié')
    const p = (await live(A)).poll
    assert.equal(p.status, 'open')
    assert.equal(p.total, 2)
    assert.equal(p.myVote, 0)
    assert.deepEqual(p.options.map(o => o.votes), [1, 0, 1])
  })

  test("un seul sondage ouvert à la fois, et les membres ne peuvent pas en lancer", async () => {
    assert.equal((await HOST.post(`${base()}/polls`, { question: 'Autre', options: ['a', 'b'] })).status, 409)
    assert.equal((await A.post(`${base()}/polls`, { question: 'Non', options: ['a', 'b'] })).status, 403)
  })

  test("clôture : plus de vote, résultats conservés", async () => {
    const id = (await live(A)).poll.id
    assert.equal((await HOST.post(`${base()}/polls/${id}/close`)).status, 200)
    const r = await A.post(`${base()}/polls/${id}/vote`, { position: 1 })
    assert.equal(r.status, 409)
    assert.equal(r.body.data?.code, 'POLL_CLOSED')
    const p = (await live(A)).poll
    assert.equal(p.status, 'closed')
    assert.equal(p.total, 2)
  })

  test('choix dupliqués et choix hors bornes refusés', async () => {
    assert.equal((await HOST.post(`${base()}/polls`, { question: 'Doublon', options: ['Oui', 'oui'] })).status, 400)
    const id = (await live(A)).poll.id
    assert.equal((await A.post(`${base()}/polls/${id}/vote`, { position: 9 })).status, 400)
  })
})

describe('questions-réponses', () => {
  let q1, q2
  test('poser une question, voter, la mettre en tête des non répondues', async () => {
    q1 = (await A.post(`${base()}/questions`, { body: 'Quel est le budget ?' })).body.id
    q2 = (await B.post(`${base()}/questions`, { body: 'Quand la prochaine réunion ?' })).body.id
    assert.ok(q1 && q2)
    assert.equal((await tokenOf(A)).status, 200)
    assert.equal((await B.post(`${base()}/questions/${q2}/vote`, { on: true })).status, 200)
    assert.equal((await B.post(`${base()}/questions/${q2}/vote`, { on: true })).status, 200, 'vote double ignoré')
    assert.equal((await C.post(`${base()}/questions/${q2}/vote`, { on: true })).status, 403, 'C non admis')
    const qs = (await live(B)).questions
    assert.equal(qs[0].id, q2, 'la plus votée en tête')
    assert.equal(qs[0].votes, 1)
    assert.equal(qs[0].voted, true)
    assert.equal(qs.find(q => q.id === q1).mine, false, "la question de A n'est pas la mienne pour B")
    assert.equal((await live(A)).questions.find(q => q.id === q1).mine, true, "mais elle l'est pour A")
  })

  test("l'organisateur marque répondu : la question passe en fin de liste", async () => {
    assert.equal((await HOST.post(`${base()}/questions/${q2}/answer`, { answered: true })).status, 200)
    const qs = (await live(B)).questions
    assert.equal(qs[qs.length - 1].id, q2)
    assert.equal(qs[qs.length - 1].answered, true)
    assert.equal((await A.post(`${base()}/questions/${q2}/answer`, { answered: false })).status, 403)
  })

  test('masquer : l\'auteur masque la sienne, personne ne masque celle d\'un autre', async () => {
    assert.equal((await B.post(`${base()}/questions/${q1}/hide`)).status, 403)
    assert.equal((await A.post(`${base()}/questions/${q1}/hide`)).status, 200)
    assert.ok(!(await live(B)).questions.some(q => q.id === q1), 'masquée pour tout le monde')
    assert.equal((await HOST.post(`${base()}/questions/${q2}/hide`)).status, 200, "l'organisateur masque tout")
    assert.equal((await live(HOST)).questions.length, 0)
  })
})

describe('présence et rapport', () => {
  test('entrer ouvre une présence, quitter la ferme, le rapport liste les personnes', async () => {
    await tokenOf(A)
    assert.equal((await A.post(`${base()}/presence/leave`)).status, 200)
    await tokenOf(A) // nouvelle connexion : nouvelle ligne
    const rows = await inOrg(tx => tx`SELECT count(*)::int AS n, count(*) FILTER (WHERE left_at IS NULL)::int AS open FROM call_presence WHERE call_id = ${call.id} AND user_id = ${A.id}`)
    assert.ok(rows[0].n >= 2, 'plusieurs entrées successives')
    assert.equal(rows[0].open, 1, 'une seule présence ouverte (chaque nouvelle entrée ferme la précédente)')
    const csv = await HOST.get(`${base()}/presence/report`)
    assert.equal(csv.status, 200)
    assert.match(csv.headers.get('content-type'), /text\/csv/)
    assert.match(csv.text, /"Nom";"Première entrée"/)
    assert.match(csv.text, /ahmed Test/)
  })

  test('seul un hôte télécharge le rapport', async () => {
    assert.equal((await A.get(`${base()}/presence/report`)).status, 403)
  })

  test("la fin de réunion ferme toutes les présences", async () => {
    assert.equal((await HOST.post(`/api/orgs/${org}/calls/${call.id}/end`)).status, 200)
    const open = await inOrg(tx => tx`SELECT count(*)::int AS n FROM call_presence WHERE call_id = ${call.id} AND left_at IS NULL`)
    assert.equal(open[0].n, 0)
  })
})

describe('réglages de l\'hôte : partage et chat', () => {
  let c2
  before(async () => {
    c2 = (await HOST.post(`/api/orgs/${org}/calls`, { title: 'Réglages' })).body
    call = c2
  })

  test('par défaut, un participant peut partager et discuter', async () => {
    const v = jwtVideo((await tokenOf(B)).body.token)
    assert.equal(v.canPublishData, true)
    const s = (v.canPublishSources ?? []).map(String)
    assert.ok(s.some(x => x === '3' || x === 'screen_share'), `partage autorisé : ${JSON.stringify(v.canPublishSources)}`)
  })

  test("l'hôte coupe le chat et le partage : les participants n'ont plus ces droits, l'hôte les garde", async () => {
    const r = await HOST.patch(`${base()}/settings`, { allowChat: false, allowScreen: false })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.deepEqual(r.body, { allowScreen: false, allowChat: false })
    const v = jwtVideo((await tokenOf(B)).body.token)
    assert.equal(v.canPublishData, false, 'chat fermé pour le participant')
    const s = (v.canPublishSources ?? []).map(String)
    assert.ok(!s.some(x => x === '3' || x === 'screen_share'), 'partage fermé pour le participant')
    assert.ok(s.some(x => x === '1' || x === 'microphone'), 'micro toujours permis')
    const h = jwtVideo((await HOST.post(`/api/orgs/${org}/calls/${call.code}/token`)).body.token)
    assert.equal(h.canPublishData, true, "l'hôte garde le chat")
    assert.equal((await live(B)).settings.allowChat, false)
  })

  test('seul un hôte change les réglages', async () => {
    assert.equal((await B.patch(`${base()}/settings`, { allowChat: true })).status, 403)
  })
})

describe('co-organisateurs', () => {
  test('seul l\'organisateur désigne les co-organisateurs, et seulement parmi les membres', async () => {
    call = (await HOST.post(`/api/orgs/${org}/calls`, { title: 'Co-organisation' })).body
    assert.equal((await A.put(`${base()}/cohosts`, { userIds: [B.id] })).status, 403, 'un membre ne désigne personne')
    assert.equal((await HOST.put(`${base()}/cohosts`, { userIds: [randomUUID()] })).status, 400, 'un inconnu est refusé')
    const ok = await HOST.put(`${base()}/cohosts`, { userIds: [A.id] })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.deepEqual(ok.body.coHosts, [A.id])
  })

  test('le co-organisateur a les droits d\'hôte : état, modération, sondage, réponse aux questions', async () => {
    assert.equal((await live(A)).host, true)
    assert.equal((await live(A)).settings.coHosts[0], A.id)
    assert.equal((await live(C)).host, false)
    assert.equal((await A.post(`${base()}/moderate`, { action: 'mute-all' })).status, 200)
    assert.equal((await C.post(`${base()}/moderate`, { action: 'mute-all' })).status, 403)
    assert.equal((await A.post(`${base()}/polls`, { question: 'Par co-hôte ?', options: ['oui', 'non'] })).status, 200)
  })

  test('le co-organisateur peut terminer la réunion ; un membre ordinaire ne le peut pas', async () => {
    const other = (await HOST.post(`/api/orgs/${org}/calls`, { title: 'Fin' })).body
    assert.equal((await C.post(`/api/orgs/${org}/calls/${other.id}/end`)).status, 403)
    await HOST.put(`/api/orgs/${org}/calls/${other.id}/cohosts`, { userIds: [A.id] })
    assert.equal((await A.post(`/api/orgs/${org}/calls/${other.id}/end`)).status, 200)
  })
})
