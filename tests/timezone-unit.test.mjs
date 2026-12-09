// Tests unitaires des fuseaux horaires : conversion heure murale ⇄ instant, validation, affichage dans les e-mails.
// Aucune base ni serveur requis. L'affichage dans les e-mails est testé dans tests/timezone.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cityOf, isValidTimeZone, zonedParts, zonedToDate } from '../shared/utils/timezone.ts'

test('fuseaux valides et invalides', () => {
  for (const ok of ['Africa/Douala', 'Europe/Paris', 'America/New_York', 'Asia/Kolkata', 'UTC', 'America/Port-au-Prince', 'Etc/GMT+5'])
    assert.equal(isValidTimeZone(ok), true, ok)
  for (const bad of ['', 'Mars/Olympus', 'Europe/Paris; DROP TABLE users', 'paris', 'Africa/', '../etc/passwd', 'x'.repeat(70), null, 42])
    assert.equal(isValidTimeZone(bad), false, String(bad))
})

test('heure murale → instant : Douala (UTC+1, sans heure d\'été)', () => {
  assert.equal(zonedToDate('2026-12-09', '16:30', 'Africa/Douala').toISOString(), '2026-12-09T15:30:00.000Z')
})

test('heure murale → instant : Paris, été (UTC+2) et hiver (UTC+1)', () => {
  assert.equal(zonedToDate('2026-07-10', '17:30', 'Europe/Paris').toISOString(), '2026-07-10T15:30:00.000Z')
  assert.equal(zonedToDate('2026-01-15', '10:00', 'Europe/Paris').toISOString(), '2026-01-15T09:00:00.000Z')
})

test('heure murale → instant : New York passe à l\'heure d\'été le 8 mars 2026', () => {
  assert.equal(zonedToDate('2026-03-07', '09:00', 'America/New_York').toISOString(), '2026-03-07T14:00:00.000Z') // EST, UTC-5
  assert.equal(zonedToDate('2026-03-09', '09:00', 'America/New_York').toISOString(), '2026-03-09T13:00:00.000Z') // EDT, UTC-4
})

test('aller-retour : instant → heure murale → instant, dans plusieurs fuseaux', () => {
  for (const tz of ['Africa/Douala', 'Europe/Paris', 'America/New_York', 'Asia/Kolkata', 'Pacific/Chatham']) {
    for (const iso of ['2026-07-10T15:30:00.000Z', '2026-01-15T03:45:00.000Z', '2026-11-01T01:30:00.000Z']) {
      const { date, time } = zonedParts(new Date(iso), tz)
      assert.equal(zonedToDate(date, time, tz).toISOString(), iso, `${tz} ${iso}`)
    }
  }
})

test('zonedParts donne la date et l\'heure locales du fuseau, pas du serveur', () => {
  assert.deepEqual(zonedParts(new Date('2026-12-09T23:30:00Z'), 'Africa/Douala'), { date: '2026-12-10', time: '00:30' })
  assert.deepEqual(zonedParts(new Date('2026-12-09T23:30:00Z'), 'America/New_York'), { date: '2026-12-09', time: '18:30' })
})

test('nom de ville affiché', () => {
  assert.equal(cityOf('Africa/Douala'), 'Douala')
  assert.equal(cityOf('America/New_York'), 'New York')
})
