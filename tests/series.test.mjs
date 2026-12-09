// Tests d'intégration des réunions récurrentes : création d'une série, occurrences, invitation d'agenda (RRULE).
// Serveur réel (BASE_URL), base réelle, Mailpit (le message brut contient le fichier agenda).
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { addMember, inbox, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025'
const local = (iso, tz) => new Intl.DateTimeFormat('fr-FR', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
const weekdayOf = (iso, tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' }).format(new Date(iso))

describe('réunions récurrentes : création', () => {
  let A, B, org
  before(async () => {
    A = await register('serorga', run)
    B = await register('seriniv', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B)
  })

  test('hebdomadaire lundi et mercredi, 4 réunions : des réunions à part entière, même série', async () => {
    // Lundi 8 mars 2027, 09:00 à Douala (UTC+1) = 08:00 UTC.
    const r = await A.post(`/api/orgs/${org}/calls`, {
      title: `Point hebdo ${run}`, scheduledAt: '2027-03-08T08:00:00Z', durationMin: 30,
      recurrence: { freq: 'weekly', interval: 1, weekdays: [0, 2], count: 4 }, inviteeIds: [B.id],
    })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(r.body.occurrences, 4)
    assert.ok(r.body.seriesId)
    const list = await A.get(`/api/orgs/${org}/meetings?from=${encodeURIComponent('2027-03-01T00:00:00Z')}&to=${encodeURIComponent('2027-03-20T00:00:00Z')}`)
    const mine = list.body.filter(m => m.seriesId === r.body.seriesId)
    assert.equal(mine.length, 4)
    assert.deepEqual(mine.map(m => weekdayOf(m.scheduledAt, 'Africa/Douala')), ['Monday', 'Wednesday', 'Monday', 'Wednesday'])
    assert.equal(new Set(mine.map(m => m.code)).size, 4, 'chaque occurrence a son propre code de salle')
    assert.ok(mine.every(m => m.durationMin === 30 && !m.detached))
  })

  test('invitation unique avec la règle, et heure en fuseau de l\'organisateur', async () => {
    const [mail] = await inbox(B.email, new RegExp(`Point hebdo ${run}`), { timeout: 10000 })
    assert.ok(mail, 'invitation reçue')
    const raw = await (await fetch(`${MAILPIT}/api/v1/message/${mail.ID}/raw`)).text()
    assert.match(raw, /RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4/)
    assert.match(raw, /DTSTART;TZID=Africa\/Douala:20270308T090000/)
    assert.match(raw, /Récurrence|R=C3=A9currence/, 'le texte présente la récurrence')
    const all = await inbox(B.email, new RegExp(`Point hebdo ${run}`), { timeout: 1000 })
    assert.equal(all.length, 1, 'un seul e-mail pour toute la série, pas un par occurrence')
  })

  test('une date de départ qui n\'est pas un jour de la règle : la série démarre au premier jour valide', async () => {
    // Mercredi 10 mars 2027, règle « chaque lundi » : la première réunion est le lundi 15.
    const r = await A.post(`/api/orgs/${org}/calls`, {
      title: `Lundis ${run}`, scheduledAt: '2027-03-10T08:00:00Z',
      recurrence: { freq: 'weekly', interval: 1, weekdays: [0], count: 2 },
    })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(weekdayOf(r.body.scheduledAt, 'Africa/Douala'), 'Monday')
    assert.equal(new Date(r.body.scheduledAt).toISOString().slice(0, 10), '2027-03-15'.slice(0, 10))
  })

  test('mensuelle jusqu\'à une date', async () => {
    const r = await A.post(`/api/orgs/${org}/calls`, {
      title: `Mensuel ${run}`, scheduledAt: '2027-01-14T14:00:00Z',
      recurrence: { freq: 'monthly', interval: 1, until: '2027-04-30' },
    })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(r.body.occurrences, 4) // 14 janv., 14 févr., 14 mars, 14 avril
  })

  test('une récurrence sans date de départ est refusée', async () => {
    const r = await A.post(`/api/orgs/${org}/calls`, { title: 'X', recurrence: { freq: 'daily', interval: 1, count: 3 } })
    assert.equal(r.status, 400)
  })

  test('une règle sans fin, ou avec les deux fins, est refusée', async () => {
    const none = await A.post(`/api/orgs/${org}/calls`, { title: 'X', scheduledAt: '2027-03-08T08:00:00Z', recurrence: { freq: 'daily', interval: 1 } })
    assert.equal(none.status, 400)
    const both = await A.post(`/api/orgs/${org}/calls`, { title: 'X', scheduledAt: '2027-03-08T08:00:00Z', recurrence: { freq: 'daily', interval: 1, count: 3, until: '2027-04-01' } })
    assert.equal(both.status, 400)
  })

  test('fréquence inconnue, intervalle absurde, plus de 60 réunions : refusés', async () => {
    const base = { title: 'X', scheduledAt: '2027-03-08T08:00:00Z' }
    assert.equal((await A.post(`/api/orgs/${org}/calls`, { ...base, recurrence: { freq: 'hourly', interval: 1, count: 3 } })).status, 400)
    assert.equal((await A.post(`/api/orgs/${org}/calls`, { ...base, recurrence: { freq: 'daily', interval: 0, count: 3 } })).status, 400)
    assert.equal((await A.post(`/api/orgs/${org}/calls`, { ...base, recurrence: { freq: 'daily', interval: 1, count: 61 } })).status, 400)
  })

  test('une série sans aucune date dans l\'année à venir : refusée', async () => {
    const r = await A.post(`/api/orgs/${org}/calls`, { title: 'X', scheduledAt: '2027-03-08T08:00:00Z', recurrence: { freq: 'daily', interval: 1, until: '2027-03-01' } })
    assert.equal(r.status, 400)
  })
})
