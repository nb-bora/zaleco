import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_EVENTS_PER_DAY, MAX_INVITATIONS_PER_DAY, quotaExceeded } from '../shared/utils/quotas.ts'

test('limites d\'usage : atteinte exacte autorisée, un de plus refusé', () => {
  assert.equal(quotaExceeded({ events: 0, invitations: 0 }, { events: MAX_EVENTS_PER_DAY, invitations: 0 }), null)
  assert.match(quotaExceeded({ events: 1, invitations: 0 }, { events: MAX_EVENTS_PER_DAY, invitations: 0 }), /réunions créées/)
  assert.equal(quotaExceeded({ events: 0, invitations: 5 }, { events: 1, invitations: MAX_INVITATIONS_PER_DAY - 5 }), null)
  assert.match(quotaExceeded({ events: 0, invitations: 5 }, { events: 1, invitations: MAX_INVITATIONS_PER_DAY - 4 }), /invitations/)
})
