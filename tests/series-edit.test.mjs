// Tests d'intégration : modification et annulation d'une réunion récurrente (série ou occurrence), lien /next.
// Serveur réel (BASE_URL), base réelle, Mailpit (le message brut contient le fichier agenda).
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { addMember, inbox, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025'
const hourOf = (iso, tz = 'Africa/Douala') => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
const dayOf = (iso, tz = 'Africa/Douala') => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))

// Les parties text/calendar sont en quoted-printable (« TZID=3DAfrica/Douala », coupures « = » en fin de ligne) : on décode avant de chercher.
const unquote = raw => raw.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))

/**
 * Attend qu'un e-mail reçu par `email` (objet contenant `subject`) contienne `pattern` dans son agenda.
 * On n'utilise pas seulement la première correspondance : l'invitation initiale a le même titre et arrive avant la mise à jour.
 */
async function hasMail(email, subject, pattern, timeout = 10000) {
  const end = Date.now() + timeout
  for (;;) {
    const msgs = await inbox(email, new RegExp(subject), { timeout: 0 })
    const raws = await Promise.all(msgs.map(m => fetch(`${MAILPIT}/api/v1/message/${m.ID}/raw`).then(r => r.text()).then(unquote)))
    if (raws.some(raw => pattern.test(raw))) return true
    if (Date.now() > end) return false
    await new Promise(r => setTimeout(r, 200))
  }
}

describe('réunions récurrentes : modification et annulation', () => {
  let A, B, org

  before(async () => {
    A = await register('sedorga', run)
    B = await register('sedinv', run)
    org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B)
  })

  /** Crée une série hebdomadaire du lundi (4 occurrences, 09:00 Douala) avec B invité. */
  async function makeSeries(title) {
    const r = await A.post(`/api/orgs/${org}/calls`, {
      title: `${title} ${run}`, scheduledAt: '2027-03-08T08:00:00Z', durationMin: 30,
      recurrence: { freq: 'weekly', interval: 1, weekdays: [0], count: 4 }, inviteeIds: [B.id],
    })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return r.body.seriesId
  }

  /** Occurrences de la série sur la période de test, dans l'ordre. */
  async function occurrencesOf(seriesId) {
    const q = `from=${encodeURIComponent('2027-03-01T00:00:00Z')}&to=${encodeURIComponent('2027-05-01T00:00:00Z')}`
    const list = await A.get(`/api/orgs/${org}/meetings?${q}`)
    return list.body.filter(m => m.seriesId === seriesId).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
  }

  test('modifier le titre de la série renomme toutes les occurrences à venir', async () => {
    const s = await makeSeries('Titre série')
    const r = await A.patch(`/api/orgs/${org}/series/${s}`, { title: `Renommée ${run}` })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    const occ = await occurrencesOf(s)
    assert.equal(occ.length, 4)
    assert.ok(occ.every(m => m.title === `Renommée ${run}`))
  })

  test('changer l\'heure de la série déplace chaque occurrence, à l\'heure du fuseau de la série', async () => {
    const s = await makeSeries('Heure série')
    const r = await A.patch(`/api/orgs/${org}/series/${s}`, { time: '10:30' })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    const occ = await occurrencesOf(s)
    assert.ok(occ.every(m => hourOf(m.scheduledAt) === '10:30'), occ.map(m => m.scheduledAt).join(' | '))
    assert.deepEqual(occ.map(m => dayOf(m.scheduledAt)), ['2027-03-08', '2027-03-15', '2027-03-22', '2027-03-29'], 'le jour ne change pas')
  })

  test('déplacer une seule occurrence la détache : elle garde sa place dans la série, les autres ne bougent pas', async () => {
    const s = await makeSeries('Déplacée')
    const [, second] = await occurrencesOf(s)
    const r = await A.patch(`/api/orgs/${org}/calls/${second.id}`, { scheduledAt: '2027-03-16T14:00:00Z' })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    const occ = await occurrencesOf(s)
    const moved = occ.find(m => m.id === second.id)
    assert.equal(moved.detached, true)
    assert.equal(dayOf(moved.scheduledAt), '2027-03-16')
    assert.equal(occ.filter(m => m.detached).length, 1, 'les autres occurrences restent liées à la série')
    assert.ok(await hasMail(B.email, `Déplacée ${run}`, /RECURRENCE-ID;TZID=Africa\/Douala:20270315T090000/), 'l\'agenda de l\'invité reçoit la date remplacée')
  })

  test('une occurrence ne peut pas changer ses invités : la série s\'en charge', async () => {
    const s = await makeSeries('Invités occurrence')
    const [first] = await occurrencesOf(s)
    const r = await A.patch(`/api/orgs/${org}/calls/${first.id}`, { inviteeIds: [] })
    assert.equal(r.status, 400)
  })

  test('annuler une occurrence retire seulement cette date (EXDATE) et laisse les autres', async () => {
    const s = await makeSeries('Annulée une fois')
    const [, , third] = await occurrencesOf(s)
    const r = await A.del(`/api/orgs/${org}/calls/${third.id}`)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    const occ = await occurrencesOf(s)
    assert.equal(occ.length, 4)
    assert.equal(occ.filter(m => m.cancelledAt).length, 1)
    assert.ok(occ.find(m => m.id === third.id).cancelledAt)
    assert.ok(await hasMail(B.email, `Annulée une fois ${run}`, /EXDATE;TZID=Africa\/Douala:20270322T090000/), 'l\'agenda retire la date annulée')
  })

  test('retirer un invité de la série lui envoie une annulation de toute la série', async () => {
    const s = await makeSeries('Retrait invité')
    const r = await A.patch(`/api/orgs/${org}/series/${s}`, { inviteeIds: [] })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.removed, 1)
    assert.ok(await hasMail(B.email, `Retrait invité ${run}`, /METHOD:CANCEL/), 'l\'invité reçoit une annulation (METHOD:CANCEL)')
  })

  test('ajouter un invité à la série l\'invite à toutes les occurrences à venir', async () => {
    const C = await register('sedadd', run)
    await addMember(A, org, C)
    const s = await makeSeries('Ajout invité')
    const r = await A.patch(`/api/orgs/${org}/series/${s}`, { inviteeIds: [B.id, C.id] })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.added, 1)
    const mine = await C.get(`/api/orgs/${org}/meetings?from=${encodeURIComponent('2027-03-01T00:00:00Z')}&to=${encodeURIComponent('2027-05-01T00:00:00Z')}`)
    assert.equal(mine.body.filter(m => m.seriesId === s).length, 4)
  })

  test('seul l\'organisateur modifie ou annule une série', async () => {
    const s = await makeSeries('Droits série')
    const patch = await B.patch(`/api/orgs/${org}/series/${s}`, { title: 'Pirate' })
    assert.equal(patch.status, 403)
    const del = await B.del(`/api/orgs/${org}/series/${s}`)
    assert.equal(del.status, 403)
  })

  test('une modification vide est refusée', async () => {
    const s = await makeSeries('Vide')
    const r = await A.patch(`/api/orgs/${org}/series/${s}`, {})
    assert.equal(r.status, 400)
  })

  test('annuler la série annule toutes les occurrences, et l\'invité reçoit l\'annulation', async () => {
    const s = await makeSeries('Annulation série')
    const r = await A.del(`/api/orgs/${org}/series/${s}`)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.cancelled, 4)
    const occ = await occurrencesOf(s)
    assert.ok(occ.every(m => m.cancelledAt))
    assert.ok(await hasMail(B.email, `Annulation série ${run}`, /METHOD:CANCEL/), 'l\'invité reçoit l\'annulation de la série')
  })

  test('une série annulée ne se modifie plus', async () => {
    const s = await makeSeries('Déjà annulée')
    await A.del(`/api/orgs/${org}/series/${s}`)
    const r = await A.patch(`/api/orgs/${org}/series/${s}`, { title: 'Trop tard' })
    assert.equal(r.status, 409)
  })

  test('/next renvoie la prochaine occurrence rejoignable, et 404 NO_UPCOMING une fois la série annulée', async () => {
    const s = await makeSeries('Lien série')
    const next = await B.get(`/api/orgs/${org}/series/${s}/next`)
    assert.equal(next.status, 200, JSON.stringify(next.body))
    const [first] = await occurrencesOf(s)
    assert.equal(next.body.code, first.code)
    assert.equal(next.body.id, first.id)

    await A.del(`/api/orgs/${org}/series/${s}`)
    const gone = await B.get(`/api/orgs/${org}/series/${s}/next`)
    assert.equal(gone.status, 404)
    assert.equal(gone.body.data?.code ?? gone.body.code, 'NO_UPCOMING')
  })
})
