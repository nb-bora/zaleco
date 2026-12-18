import { MAX_EVENTS_PER_DAY, MAX_INVITATIONS_PER_DAY, QUOTA_WINDOW_HOURS } from '../../../../shared/utils/quotas.ts'
import { usageOf } from '../../../utils/quotas'

// Mon usage de l'agenda sur la période glissante, face aux limites.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const u = await withOrg(orgId, tx => usageOf(tx, user.id))
  return { windowHours: QUOTA_WINDOW_HOURS, events: { used: u.events, limit: MAX_EVENTS_PER_DAY }, invitations: { used: u.invitations, limit: MAX_INVITATIONS_PER_DAY } }
})
