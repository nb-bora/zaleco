import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decideSlots } from '../shared/utils/bookings.ts'

const st = d => d.map(x => x.status)
const T = true, F = false

test('politique « tout accepter » et « gestionnaire »', () => {
  assert.deepEqual(st(decideSlots('all', [T, F])), ['accepted', 'accepted'])
  assert.deepEqual(st(decideSlots('manual', [T, F, F])), ['pending', 'pending', 'pending'])
})
test('une date seule : sans conflit acceptée, sinon refusée avec motif', () => {
  assert.deepEqual(st(decideSlots('conflict_free', [F])), ['accepted'])
  const [d] = decideSlots('conflict_free', [T])
  assert.equal(d.status, 'declined'); assert.match(d.reason, /Déjà réservée/)
})
test('série : aucune date en conflit, tout est accepté', () => {
  assert.deepEqual(st(decideSlots('conflict_free', [F, F, F])), ['accepted', 'accepted', 'accepted'])
})
test('série : conflits ≤ 8 et ≤ moitié : seules les dates en conflit sont refusées', () => {
  assert.deepEqual(st(decideSlots('conflict_free', [F, T, F, F])), ['accepted', 'declined', 'accepted', 'accepted'])
  assert.deepEqual(st(decideSlots('conflict_free', [T, F])), ['declined', 'accepted'], 'exactement la moitié : accepté')
})
test('série : plus de la moitié en conflit : toute la série est refusée', () => {
  const r = decideSlots('conflict_free', [T, T, F])
  assert.deepEqual(st(r), ['declined', 'declined', 'declined'])
  assert.match(r[0].reason, /Série refusée/)
})
test('série : 8 conflits sur 16 acceptés ; 9 conflits sur 30 refusés en entier (limite de 8)', () => {
  const ok = [...Array(8).fill(T), ...Array(8).fill(F)]
  assert.equal(st(decideSlots('conflict_free', ok)).filter(s => s === 'accepted').length, 8)
  const bad = [...Array(9).fill(T), ...Array(21).fill(F)]
  assert.equal(st(decideSlots('conflict_free', bad)).every(s => s === 'declined'), true)
})
