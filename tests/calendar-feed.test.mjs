// Tests d'intégration : agenda d'abonnement (lien ICS secret, révocable, sans session).
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { addMember, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
const BASE = process.env.BASE_URL ?? 'http://localhost:3000'

/** Lit l'agenda par son URL, sans aucune session (comme le ferait une application d'agenda). */
async function readFeed(url) {
  const res = await fetch(url, { redirect: 'manual' })
  return { status: res.status, headers: res.headers, text: res.status === 200 ? await res.text() : '' }
}

describe('agenda d\'abonnement (lien ICS)', () => {
  let A, B, C, org, meetingId, bUrl

  before(async () => {
    A = await register('feedorga', run)
    B = await register('feedinv', run)
    C = await register('feedother', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B)
    await addMember(A, org, C)
    const r = await A.post(`/api/orgs/${org}/calls`, { title: `Agenda ${run}`, scheduledAt: '2027-04-12T09:00:00Z', durationMin: 60, inviteeIds: [B.id] })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    meetingId = r.body.id
  })

  test('sans lien, pas d\'abonnement ; créer le lien renvoie une URL ; la liste d\'état ne la rejoue jamais', async () => {
    assert.equal((await B.get('/api/calendar/subscription')).body.active, false)
    const created = await B.post('/api/calendar/subscription', {})
    assert.equal(created.status, 200, JSON.stringify(created.body))
    assert.match(created.body.url, /\/api\/calendar\/[A-Za-z0-9_-]{43}$/)
    bUrl = created.body.url
    const state = await B.get('/api/calendar/subscription')
    assert.equal(state.body.active, true)
    assert.equal(JSON.stringify(state.body).includes(bUrl.split('/').pop()), false, 'le jeton n\'est jamais relu')
  })

  test('l\'agenda, lu sans session, liste les réunions de l\'invité en ICS publié', async () => {
    const feed = await readFeed(bUrl)
    assert.equal(feed.status, 200)
    assert.match(feed.headers.get('content-type'), /text\/calendar/)
    assert.match(feed.headers.get('cache-control'), /no-store/)
    assert.equal(feed.headers.get('referrer-policy'), 'no-referrer')
    assert.match(feed.text, /METHOD:PUBLISH/)
    assert.doesNotMatch(feed.text, /METHOD:REQUEST/, 'pas une invitation : l\'agenda ne notifie pas')
    assert.ok(feed.text.includes(`UID:${meetingId}@zaleko`))
    assert.ok(feed.text.includes(`SUMMARY:Agenda ${run}`))
    assert.ok(feed.text.includes('DTSTART:20270412T090000Z'))
    assert.doesNotMatch(feed.text, /BEGIN:VALARM/, 'pas de rappel dans un agenda abonné')
  })

  test('une personne non invitée n\'y voit pas la réunion', async () => {
    const c = await C.post('/api/calendar/subscription', {})
    const feed = await readFeed(c.body.url)
    assert.equal(feed.status, 200)
    assert.equal(feed.text.includes(meetingId), false)
  })

  test('une réunion annulée disparaît de l\'agenda', async () => {
    await A.del(`/api/orgs/${org}/calls/${meetingId}`)
    const feed = await readFeed(bUrl)
    assert.equal(feed.text.includes(meetingId), false)
  })

  test('renouveler le lien rend l\'ancien inutilisable', async () => {
    const renewed = await B.post('/api/calendar/subscription', {})
    assert.notEqual(renewed.body.url, bUrl)
    assert.equal((await readFeed(bUrl)).status, 404, 'ancien lien')
    assert.equal((await readFeed(renewed.body.url)).status, 200, 'nouveau lien')
    bUrl = renewed.body.url
  })

  test('révoquer le lien : 404 aussitôt, et l\'état passe à inactif', async () => {
    const r = await B.del('/api/calendar/subscription')
    assert.equal(r.body.revoked, true)
    assert.equal((await readFeed(bUrl)).status, 404)
    assert.equal((await B.get('/api/calendar/subscription')).body.active, false)
    assert.equal((await B.del('/api/calendar/subscription')).body.revoked, false, 'déjà révoqué')
  })

  test('jeton inconnu ou mal formé : 404, sans indice', async () => {
    assert.equal((await readFeed(`${BASE}/api/calendar/abc`)).status, 404)
    assert.equal((await readFeed(`${BASE}/api/calendar/${'a'.repeat(43)}`)).status, 404)
  })
})
