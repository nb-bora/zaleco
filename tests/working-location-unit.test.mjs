import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bannerVisible, rankBuildings } from '../shared/utils/calendar-settings.ts'

const now = new Date('2027-03-10T10:00:00Z')
const base = { enabled: true, mode: 'until_set', repeatDays: 7, hasToday: false, dismissedAt: null, now }

test('rappel : jamais si désactivé ou si le lieu du jour est renseigné', () => {
  assert.equal(bannerVisible({ ...base, enabled: false }), false)
  assert.equal(bannerVisible({ ...base, hasToday: true }), false)
  assert.equal(bannerVisible(base), true)
})
test('rappel : « jusqu\'à renseigné » ignore la fermeture ; « jusqu\'à fermeture » la respecte', () => {
  const d = new Date(now.getTime() - 1000)
  assert.equal(bannerVisible({ ...base, dismissedAt: d }), true)
  assert.equal(bannerVisible({ ...base, mode: 'until_dismissed', dismissedAt: d }), false)
  assert.equal(bannerVisible({ ...base, mode: 'until_dismissed' }), true)
})
test('rappel : mode répétition revient après N jours', () => {
  const ago = n => new Date(now.getTime() - n * 86_400_000)
  assert.equal(bannerVisible({ ...base, mode: 'repeat', dismissedAt: ago(6.9) }), false)
  assert.equal(bannerVisible({ ...base, mode: 'repeat', dismissedAt: ago(7) }), true)
  assert.equal(bannerVisible({ ...base, mode: 'repeat', repeatDays: 1, dismissedAt: ago(1) }), true)
  assert.equal(bannerVisible({ ...base, mode: 'repeat' }), true)
})
test('bâtiments classés par présence, puis par code ; inconnus ignorés', () => {
  const info = new Map([['a', { code: 'B2' }], ['b', { code: 'A1' }], ['c', { code: 'C3' }]])
  const r = rankBuildings(new Map([['a', 2], ['b', 2], ['c', 5], ['zz', 9]]), info)
  assert.deepEqual(r.map(x => [x.buildingId, x.people]), [['c', 5], ['b', 2], ['a', 2]])
})
