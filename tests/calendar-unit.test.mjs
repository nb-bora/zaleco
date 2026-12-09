// Tests unitaires du calendrier : arithmétique de dates, grilles, placement des réunions qui se chevauchent.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addDays, layoutDay, minutesOf, monthCells, monthOf, mondayOf, weekDays, weekdayIndex } from '../shared/utils/calendar.ts'

test('addDays traverse les mois, années et bissextiles', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2028-02-28', 1), '2028-02-29')
  assert.equal(addDays('2027-03-01', -1), '2027-02-28')
  assert.equal(addDays('2026-12-09', 0), '2026-12-09')
})

test('jour de la semaine : lundi = 0', () => {
  assert.equal(weekdayIndex('2026-12-07'), 0) // lundi
  assert.equal(weekdayIndex('2026-12-09'), 2) // mercredi
  assert.equal(weekdayIndex('2026-12-13'), 6) // dimanche
})

test('semaine : du lundi au dimanche, y compris quand la date est un dimanche', () => {
  assert.equal(mondayOf('2026-12-09'), '2026-12-07')
  assert.equal(mondayOf('2026-12-13'), '2026-12-07')
  assert.deepEqual(weekDays('2026-12-30'), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'])
})

test('mois : 42 cases, commencent un lundi, couvrent le mois entier', () => {
  const cells = monthCells('2026-12-09')
  assert.equal(cells.length, 42)
  assert.equal(weekdayIndex(cells[0]), 0)
  assert.ok(cells.includes('2026-12-01') && cells.includes('2026-12-31'))
  assert.equal(cells[0], '2026-11-30') // 1er décembre 2026 = mardi
})

test('mois : février bissextile et mois qui commence un lundi', () => {
  const feb = monthCells('2028-02-10')
  assert.ok(feb.includes('2028-02-29'))
  assert.equal(feb[0], '2028-01-31')
  const jun = monthCells('2027-06-15') // 1er juin 2027 = mardi
  assert.equal(jun[0], '2027-05-31')
  const may = monthCells('2027-05-01') // 1er mai 2027 = samedi
  assert.equal(may[0], '2027-04-26')
})

test('monthOf et minutesOf', () => {
  assert.deepEqual(monthOf('2026-12-09'), { year: 2026, month: 11 })
  assert.equal(minutesOf('00:00'), 0)
  assert.equal(minutesOf('16:30'), 990)
  assert.equal(minutesOf('23:59'), 1439)
})

test('placement : réunions sans chevauchement → une colonne chacune', () => {
  const out = layoutDay([{ start: 600, end: 660 }, { start: 660, end: 720 }])
  assert.deepEqual(out.map(p => [p.col, p.cols]), [[0, 1], [0, 1]])
})

test('placement : deux réunions simultanées se partagent la largeur', () => {
  const out = layoutDay([{ start: 600, end: 660 }, { start: 630, end: 690 }])
  assert.deepEqual(out.map(p => [p.col, p.cols]), [[0, 2], [1, 2]])
})

test('placement : trois réunions dont deux se chevauchent seulement', () => {
  const ev = [{ start: 540, end: 600 }, { start: 560, end: 620 }, { start: 610, end: 640 }]
  const out = layoutDay(ev)
  // 1 et 2 se chevauchent (colonnes 0 et 1) ; 3 commence après la fin de 1 : réutilise la colonne 0 du groupe.
  assert.equal(out[0].cols, 2)
  assert.equal(out[1].cols, 2)
  assert.equal(out[2].cols, 2)
  assert.equal(out[2].col, 0)
})

test('placement : l\'ordre d\'entrée est préservé dans la sortie', () => {
  const out = layoutDay([{ start: 700, end: 760 }, { start: 600, end: 660 }])
  assert.equal(out[0].index, 0)
  assert.equal(out[1].index, 1)
  assert.equal(out.length, 2)
})
