// Tests unitaires des réunions récurrentes : dates d'occurrence et texte de la règle. Aucune base requise.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_OCCURRENCES, occurrenceDates, recurrenceText } from '../shared/utils/recurrence.ts'

const FAR = '2099-12-31'

test('quotidienne : nombre d\'occurrences et fin incluse', () => {
  assert.deepEqual(occurrenceDates('2026-12-09', { freq: 'daily', interval: 1, count: 3 }, FAR), ['2026-12-09', '2026-12-10', '2026-12-11'])
  assert.deepEqual(occurrenceDates('2026-12-30', { freq: 'daily', interval: 1, until: '2027-01-01' }, FAR), ['2026-12-30', '2026-12-31', '2027-01-01'])
})

test('quotidienne tous les 3 jours', () => {
  assert.deepEqual(occurrenceDates('2026-12-09', { freq: 'daily', interval: 3, count: 3 }, FAR), ['2026-12-09', '2026-12-12', '2026-12-15'])
})

test('hebdomadaire : plusieurs jours, départ au milieu de la semaine', () => {
  // Mercredi 9 déc. 2026 ; lundi et vendredi : vendredi 11, lundi 14, vendredi 18, lundi 21…
  const d = occurrenceDates('2026-12-09', { freq: 'weekly', interval: 1, weekdays: [4, 0], count: 4 }, FAR)
  assert.deepEqual(d, ['2026-12-11', '2026-12-14', '2026-12-18', '2026-12-21'])
})

test('hebdomadaire sans jour explicite : le jour de départ', () => {
  assert.deepEqual(occurrenceDates('2026-12-09', { freq: 'weekly', interval: 1, count: 3 }, FAR), ['2026-12-09', '2026-12-16', '2026-12-23'])
})

test('hebdomadaire toutes les 2 semaines', () => {
  assert.deepEqual(occurrenceDates('2026-12-09', { freq: 'weekly', interval: 2, count: 3 }, FAR), ['2026-12-09', '2026-12-23', '2027-01-06'])
})

test('mensuelle : les mois sans ce jour sont sautés (le 31)', () => {
  const d = occurrenceDates('2026-10-31', { freq: 'monthly', interval: 1, count: 4 }, FAR)
  assert.deepEqual(d, ['2026-10-31', '2026-12-31', '2027-01-31', '2027-03-31'])
})

test('mensuelle : le 29 février n\'existe qu\'une année sur quatre', () => {
  const d = occurrenceDates('2027-01-29', { freq: 'monthly', interval: 1, count: 2 }, FAR)
  assert.deepEqual(d, ['2027-01-29', '2027-03-29'])
  const bis = occurrenceDates('2028-01-29', { freq: 'monthly', interval: 1, count: 2 }, FAR)
  assert.deepEqual(bis, ['2028-01-29', '2028-02-29'])
})

test('mensuelle passant d\'une année à l\'autre', () => {
  assert.deepEqual(occurrenceDates('2026-11-14', { freq: 'monthly', interval: 3, count: 3 }, FAR), ['2026-11-14', '2027-02-14', '2027-05-14'])
})

test('l\'horizon coupe les occurrences au-delà', () => {
  const d = occurrenceDates('2026-12-09', { freq: 'weekly', interval: 1, count: 10 }, '2026-12-20')
  assert.deepEqual(d, ['2026-12-09', '2026-12-16'])
})

test('plafond de sécurité', () => {
  const d = occurrenceDates('2026-12-09', { freq: 'daily', interval: 1, count: 500 }, '2030-01-01')
  assert.equal(d.length, MAX_OCCURRENCES)
})

test('aucune occurrence avant le départ', () => {
  const d = occurrenceDates('2026-12-09', { freq: 'weekly', interval: 1, weekdays: [0], count: 2 }, FAR)
  assert.ok(d.every(x => x >= '2026-12-09'))
  assert.equal(d[0], '2026-12-14') // premier lundi après le mercredi de départ
})

test('texte de la règle', () => {
  assert.equal(recurrenceText({ freq: 'daily', interval: 1, count: 5 }, '09:00'), 'Tous les jours à 09:00, 5 réunions')
  assert.equal(recurrenceText({ freq: 'weekly', interval: 1, weekdays: [0, 2, 4] }, '15:00', '2026-12-07'), 'Chaque lundi, mercredi et vendredi à 15:00')
  assert.equal(recurrenceText({ freq: 'weekly', interval: 2, weekdays: [0] }, '15:00', '2026-12-07'), 'Toutes les 2 semaines, le lundi à 15:00')
  assert.equal(recurrenceText({ freq: 'monthly', interval: 1, until: '2027-03-02' }, '08:30', '2026-12-14'), 'Chaque mois, le 14 à 08:30, jusqu\'au 2 mars 2027')
})
