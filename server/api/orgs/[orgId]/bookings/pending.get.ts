import { pendingFor } from '../../../../utils/bookings'

// Demandes de réservation en attente que la personne peut traiter (gestionnaire, ou administrateur quand aucun gestionnaire n'est désigné).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user, role } = await requireMember(event, orgId)
  return withOrg(orgId, tx => pendingFor(tx, user.id, role))
})
