// Tests d'intégration des fuseaux horaires : préférence du compte, rejet des valeurs invalides,
// et e-mails de réunion présentés à l'heure de chaque destinataire.
// Serveur réel (BASE_URL), base réelle, Mailpit. Lancement : voir README (section Tests).
import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'
import { addMember, inbox, register } from './lib/zaleko-client.mjs'

const run = Date.now().toString(36)
// Réunion à 15:30 UTC en plein été : 16:30 à Douala, 17:30 à Paris (UTC+2), 11:30 à New York (UTC-4).
const SCHEDULED = '2027-07-10T15:30:00Z'

describe('fuseau horaire du compte', () => {
  let A, B
  before(async () => {
    A = await register('tzorga', run)
    B = await register('tzinvite', run)
  })

  test('par défaut : fuseau d\'origine', async () => {
    const me = await A.get('/api/auth/me')
    assert.equal(me.status, 200)
    assert.equal(me.body.user.timezone, 'Africa/Douala')
  })

  test('un fuseau inconnu est refusé, sans rien modifier', async () => {
    const r = await A.patch('/api/auth/me', { timezone: 'Mars/Olympus' })
    assert.equal(r.status, 400)
    assert.equal((await A.get('/api/auth/me')).body.user.timezone, 'Africa/Douala')
  })

  test('une injection dans le fuseau est refusée', async () => {
    const r = await A.patch('/api/auth/me', { timezone: 'Europe/Paris\'; DROP TABLE users;--' })
    assert.equal(r.status, 400)
  })

  test('un fuseau valide est enregistré, sans toucher au nom', async () => {
    const before = (await A.get('/api/auth/me')).body.user.displayName
    const r = await A.patch('/api/auth/me', { timezone: 'Europe/Paris' })
    assert.equal(r.status, 200)
    const me = (await A.get('/api/auth/me')).body.user
    assert.equal(me.timezone, 'Europe/Paris')
    assert.equal(me.displayName, before)
  })

  test('une requête vide est refusée', async () => {
    assert.equal((await A.patch('/api/auth/me', {})).status, 400)
  })

  test('les e-mails de réunion donnent l\'heure du destinataire', async () => {
    // B reste sur le fuseau d'origine (Douala) ; A est à Paris, mais c'est B qui reçoit l'invitation.
    const org = (await A.get('/api/auth/me')).body.orgs[0].id
    await addMember(A, org, B)
    const title = `Revue fuseaux ${run}`
    const r = await A.post(`/api/orgs/${org}/calls`, { title, scheduledAt: SCHEDULED, durationMin: 30, inviteeIds: [B.id] })
    assert.equal(r.status, 201, JSON.stringify(r.body))

    const [mail] = await inbox(B.email, new RegExp(`Invitation : ${title}`), { timeout: 10000 })
    assert.ok(mail, 'invitation reçue par B')
    const text = await (await fetch(`${process.env.MAILPIT_URL ?? 'http://localhost:8025'}/api/v1/message/${mail.ID}`)).json()
    assert.match(text.Subject, /16:30/, `B est à Douala : ${text.Subject}`)
    assert.match(text.Text, /heure de Douala/)
    assert.doesNotMatch(text.Text, /17:30/)
  })

  test('après changement de fuseau, le destinataire voit son nouvel horaire', async () => {
    const org = (await A.get('/api/auth/me')).body.orgs[0].id
    await B.patch('/api/auth/me', { timezone: 'America/New_York' })
    const title = `Revue NY ${run}`
    const r = await A.post(`/api/orgs/${org}/calls`, { title, scheduledAt: SCHEDULED, durationMin: 30, inviteeIds: [B.id] })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    const [mail] = await inbox(B.email, new RegExp(`Invitation : ${title}`), { timeout: 10000 })
    assert.ok(mail, 'invitation reçue par B')
    const full = await (await fetch(`${process.env.MAILPIT_URL ?? 'http://localhost:8025'}/api/v1/message/${mail.ID}`)).json()
    assert.match(full.Subject, /11:30/, `B est à New York : ${full.Subject}`)
    assert.match(full.Text, /heure de New York/)
  })
})
