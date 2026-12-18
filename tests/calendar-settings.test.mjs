// Tests d'intégration : réglages d'agenda de l'organisation, préférences personnelles, partage, agenda d'abonnement, time insights, archivage.
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { addMember, inbox, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025'
const at = (day, hh, mm = 0) => `2027-${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00Z`
// Le message brut est en quoted-printable : on retire les coupures de ligne et on décode « = ».
const rawOf = async m => (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}/raw`)).text()).replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
const readFeed = url => fetch(url).then(r => r.text())

async function world(tag, n = 3) {
  const A = await register(`${tag}adm`, run)
  const users = []
  for (let i = 0; i < n; i++) users.push(await register(`${tag}u${i}`, run))
  const org = (await A.get('/api/auth/me')).body.orgs[0].id
  for (const u of users) await addMember(A, org, u)
  return { A, users, org, set: over => A.put(`/api/orgs/${org}/calendar-settings`, over), meet: (c, over = {}) => c.post(`/api/orgs/${org}/calls`, { title: `Réu ${tag} ${run}`, scheduledAt: at('05-04', 9), ...over }) }
}

describe('réglages de l\'organisation', () => {
  let w, B, C
  before(async () => { w = await world('cs', 2); [B, C] = w.users })

  test('valeurs par défaut lisibles par tous ; adresse d\'archivage réservée aux administrateurs', async () => {
    const r = await B.get(`/api/orgs/${w.org}/calendar-settings`)
    assert.equal(r.status, 200)
    assert.deepEqual({ d: r.body.defaultDurationMin, b: r.body.margin, a: r.body.autoAddDefault, l: r.body.autoAddLocked, t: r.body.timeInsights, s: r.body.shareDefault, r: r.body.releaseUnused, p: r.body.autoreplace },
      { d: 60, b: 'none', a: 'all', l: false, t: true, s: 'free_busy', r: false, p: true })
    assert.equal(r.body.me.shareLevel, 'free_busy'); assert.equal(r.body.me.own.shareLevel, null)
    await w.set({ archiveEmail: `archive.${run}@test.zaleko.local` })
    assert.equal((await B.get(`/api/orgs/${w.org}/calendar-settings`)).body.archiveEmail, null)
    assert.equal((await w.A.get(`/api/orgs/${w.org}/calendar-settings`)).body.archiveEmail, `archive.${run}@test.zaleko.local`)
    await w.set({ archiveEmail: null })
  })

  test('modification partielle, réservée aux administrateurs, avec validation', async () => {
    assert.equal((await B.put(`/api/orgs/${w.org}/calendar-settings`, { margin: 'end_earlier' })).status, 403)
    const ok = await w.set({ margin: 'end_earlier', defaultDurationMin: 45 })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    const now = (await w.A.get(`/api/orgs/${w.org}/calendar-settings`)).body
    assert.equal(now.margin, 'end_earlier'); assert.equal(now.defaultDurationMin, 45); assert.equal(now.autoreplace, true, 'les autres réglages ne bougent pas')
    for (const bad of [{ defaultDurationMin: 10 }, { defaultDurationMin: 500 }, { margin: 'beaucoup' }, { shareDefault: 'tout' }, { archiveEmail: 'pas-un-mail' }, {}]) {
      assert.equal((await w.set(bad)).status, 400, JSON.stringify(bad))
    }
    assert.equal((await C.get(`/api/orgs/${w.org}/calendar-settings`)).body.me.margin, 'end_earlier')
  })

  test('durée par défaut : appliquée si la réunion n\'en précise pas', async () => {
    const a = await w.meet(B)
    assert.equal(a.status, 201, JSON.stringify(a.body))
    assert.equal(a.body.durationMin, 45)
    const b = await w.meet(B, { scheduledAt: at('05-05', 9), durationMin: 30 })
    assert.equal(b.body.durationMin, 30)
  })

  test('préférences personnelles : surchargent le défaut, `null` revient à l\'organisation', async () => {
    const p = await B.put(`/api/orgs/${w.org}/calendar-prefs`, { margin: 'start_later', shareLevel: 'all' })
    assert.equal(p.status, 200, JSON.stringify(p.body))
    assert.equal(p.body.margin, 'start_later'); assert.equal(p.body.shareLevel, 'all')
    assert.equal((await C.get(`/api/orgs/${w.org}/calendar-settings`)).body.me.margin, 'end_earlier', 'les autres ne sont pas touchés')
    const back = await B.put(`/api/orgs/${w.org}/calendar-prefs`, { margin: null })
    assert.equal(back.body.margin, 'end_earlier'); assert.equal(back.body.shareLevel, 'all', 'les champs absents restent')
    assert.equal((await B.put(`/api/orgs/${w.org}/calendar-prefs`, { margin: 'x' })).status, 400)
    assert.equal((await B.put(`/api/orgs/${w.org}/calendar-prefs`, {})).status, 400)
  })

  test('ajout des invitations imposé par l\'organisation : choisir « toutes » est refusé', async () => {
    await w.set({ autoAddLocked: true })
    assert.equal((await B.put(`/api/orgs/${w.org}/calendar-prefs`, { autoAdd: 'all' })).status, 409)
    assert.equal((await B.get(`/api/orgs/${w.org}/calendar-settings`)).body.me.autoAdd, 'after_response')
    await w.set({ autoAddLocked: false })
  })
})

describe('partage de l\'agenda', () => {
  let w, B, C, D
  before(async () => {
    w = await world('sh', 3); [B, C, D] = w.users
    await w.meet(B, { scheduledAt: at('06-01', 9), title: `Privé B ${run}` })
    await w.meet(C, { scheduledAt: at('06-01', 9), title: `Ouvert C ${run}` })
    await w.meet(D, { scheduledAt: at('06-01', 9), title: `Libre D ${run}` })
  })
  const avail = (c, ids) => c.get(`/api/orgs/${w.org}/availability?from=${encodeURIComponent(at('06-01', 8))}&to=${encodeURIComponent(at('06-01', 12))}&userIds=${ids.join(',')}`)

  test('libre/occupé par défaut : créneaux sans titre', async () => {
    const r = await avail(C, [B.id])
    assert.equal(r.body.busy.length, 1); assert.equal(r.body.busy[0].title, undefined); assert.deepEqual(r.body.hidden, [])
  })

  test('« ne pas partager » : un membre ne voit rien (et le sait) ; un administrateur voit tout', async () => {
    await B.put(`/api/orgs/${w.org}/calendar-prefs`, { shareLevel: 'none' })
    const r = await avail(C, [B.id, D.id])
    assert.deepEqual(r.body.hidden, [B.id])
    assert.equal(r.body.busy.every(x => x.userId === D.id), true)
    const adm = await avail(w.A, [B.id])
    assert.deepEqual(adm.body.hidden, []); assert.match(adm.body.busy[0].title, /Privé B/)
    assert.deepEqual((await avail(B, [B.id])).body.hidden, [], 'chacun voit toujours le sien')
  })

  test('« tous les détails » : le titre est visible', async () => {
    await C.put(`/api/orgs/${w.org}/calendar-prefs`, { shareLevel: 'all' })
    const r = await avail(D, [C.id])
    assert.match(r.body.busy[0].title, /Ouvert C/)
  })

  test('agenda d\'un membre : 403 si non partagé, libre/occupé sans titre, détails si partagés', async () => {
    const q = `from=${encodeURIComponent(at('06-01', 0))}&to=${encodeURIComponent(at('06-02', 0))}`
    const none = await C.get(`/api/orgs/${w.org}/members/${B.id}/agenda?${q}`)
    assert.equal(none.status, 403); assert.equal(none.body.data.code, 'AGENDA_NOT_SHARED')
    assert.equal((await w.A.get(`/api/orgs/${w.org}/members/${B.id}/agenda?${q}`)).status, 200)
    const fb = await C.get(`/api/orgs/${w.org}/members/${D.id}/agenda?${q}`)
    assert.equal(fb.body.level, 'free_busy'); assert.equal(fb.body.events[0].title, undefined)
    const all = await D.get(`/api/orgs/${w.org}/members/${C.id}/agenda?${q}`)
    assert.equal(all.body.level, 'all'); assert.match(all.body.events[0].title, /Ouvert C/)
    assert.equal((await C.get(`/api/orgs/${w.org}/members/${w.A.id}/agenda?${q}`)).status, 200)
    assert.equal((await C.get(`/api/orgs/${w.org}/members/00000000-0000-4000-8000-000000000000/agenda?${q}`)).status, 404)
  })

  test('l\'organisation peut tout fermer par défaut', async () => {
    await w.set({ shareDefault: 'none' })
    const r = await avail(B, [D.id])
    assert.deepEqual(r.body.hidden, [D.id], 'D n\'a pas de préférence : il suit le défaut de l\'organisation')
  })
})

describe('agenda d\'abonnement : ajout des invitations', () => {
  test('« après ma réponse » : l\'invitation n\'entre dans l\'agenda qu\'une fois acceptée', async () => {
    const w = await world('fd', 2); const [B] = w.users
    const m = await w.meet(w.A, { scheduledAt: at('07-01', 9), title: `Invit ${run}`, inviteeIds: [B.id] })
    const url = (await B.post('/api/calendar/subscription', {})).body.url
    assert.match(await readFeed(url), new RegExp(`Invit ${run}`), 'par défaut : toutes les invitations')
    await B.put(`/api/orgs/${w.org}/calendar-prefs`, { autoAdd: 'after_response' })
    assert.doesNotMatch(await readFeed(url), new RegExp(`Invit ${run}`), 'pas encore répondu')
    await B.post(`/api/orgs/${w.org}/calls/${m.body.id}/rsvp`, { rsvp: 'maybe' })
    assert.match(await readFeed(url), new RegExp(`Invit ${run}`), 'peut-être suffit')
    await B.post(`/api/orgs/${w.org}/calls/${m.body.id}/rsvp`, { rsvp: 'no' })
    assert.doesNotMatch(await readFeed(url), new RegExp(`Invit ${run}`), 'refusée : absente')
  })
})

describe('time insights', () => {
  test('heures de réunion par semaine ; désactivable par l\'organisation et par la personne', async () => {
    const w = await world('ti', 1); const [B] = w.users
    await w.meet(B, { scheduledAt: at('08-02', 9), durationMin: 60 }) // lundi
    await w.meet(B, { scheduledAt: at('08-04', 9), durationMin: 90 }) // mercredi, même semaine
    await w.meet(B, { scheduledAt: at('08-10', 9), durationMin: 30 }) // semaine suivante
    const declined = await w.meet(w.A, { scheduledAt: at('08-03', 9), durationMin: 120, inviteeIds: [B.id] })
    await B.post(`/api/orgs/${w.org}/calls/${declined.body.id}/rsvp`, { rsvp: 'no' })
    const q = `from=${encodeURIComponent(at('08-01', 0))}&to=${encodeURIComponent(at('08-20', 0))}`
    const r = await B.get(`/api/orgs/${w.org}/my-time?${q}`)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.deepEqual(r.body.weeks.map(x => [x.start, x.hours, x.meetings]), [['2027-08-02', 2.5, 2], ['2027-08-09', 0.5, 1]], 'la réunion déclinée ne compte pas')
    assert.equal(r.body.totalHours, 3)
    await B.put(`/api/orgs/${w.org}/calendar-prefs`, { timeInsights: false })
    assert.equal((await B.get(`/api/orgs/${w.org}/my-time?${q}`)).body.enabled, false)
    await B.put(`/api/orgs/${w.org}/calendar-prefs`, { timeInsights: true })
    await w.set({ timeInsights: false })
    assert.equal((await B.get(`/api/orgs/${w.org}/my-time?${q}`)).body.enabled, false, 'désactivé pour toute l\'organisation')
    assert.equal((await B.get(`/api/orgs/${w.org}/my-time?from=${encodeURIComponent(at('01-01', 0))}&to=${encodeURIComponent(at('12-01', 0))}`)).status, 400)
  })
})

describe('archivage', () => {
  test('création, modification, annulation d\'une réunion et d\'une série : une copie ICS à l\'adresse d\'archivage', async () => {
    const w = await world('ar', 1); const [B] = w.users
    const addr = `journal.${run}@test.zaleko.local`
    await w.set({ archiveEmail: addr })
    const m = await w.meet(B, { title: `Journal ${run}`, scheduledAt: at('09-06', 9), inviteeIds: [w.A.id] })
    const [created] = await inbox(addr, /\[Archive\].*Journal/)
    assert.ok(created, 'copie de création')
    assert.match(await rawOf(created), /METHOD:REQUEST/)
    await B.patch(`/api/orgs/${w.org}/calls/${m.body.id}`, { title: `Journal modifié ${run}` })
    assert.ok((await inbox(addr, /\[Archive\].*Modifiée/))[0], 'copie de modification')
    await B.del(`/api/orgs/${w.org}/calls/${m.body.id}`)
    const [cancelled] = await inbox(addr, /\[Archive\].*Annulée/)
    assert.ok(cancelled, "copie d'annulation"); assert.match(await rawOf(cancelled), /METHOD:CANCEL/)
    const s = await w.meet(B, { title: `Série journal ${run}`, scheduledAt: at('09-13', 9), recurrence: { freq: 'daily', interval: 1, count: 3 } })
    const [ser] = await inbox(addr, /\[Archive\].*Série journal/)
    assert.ok(ser, 'copie de série'); assert.match(await rawOf(ser), /RRULE:FREQ=DAILY/)
    await B.del(`/api/orgs/${w.org}/series/${s.body.seriesId}`)
    assert.ok((await inbox(addr, /\[Archive\].*Série annulée/))[0], 'copie d\'annulation de série')
  })

  test('sans adresse, aucune copie ; l\'adresse effacée arrête l\'archivage', async () => {
    const w = await world('an', 1); const [B] = w.users
    const addr = `vide.${run}@test.zaleko.local`
    await w.meet(B, { title: `Sans archive ${run}`, scheduledAt: at('09-07', 9) })
    assert.equal((await inbox(addr, /Archive/, { timeout: 800 })).length, 0)
    await w.set({ archiveEmail: addr }); await w.set({ archiveEmail: null })
    await w.meet(B, { title: `Après effacement ${run}`, scheduledAt: at('09-08', 9) })
    assert.equal((await inbox(addr, /Archive/, { timeout: 800 })).length, 0)
  })
})
