import { z } from 'zod'

const Body = z.object({
  autoAccept: z.enum(['conflict_free', 'all', 'manual']),
  shareLevel: z.enum(['free_busy', 'details']),
  notifyScheduled: z.boolean(),
  notifyChanged: z.boolean(),
  notifyCancelled: z.boolean(),
  /** Planning du jour par e-mail aux gestionnaires (une fois par jour). */
  notifyDaily: z.boolean().default(false),
  /** Jamais libérée automatiquement, même si tous les invités déclinent. */
  exemptRelease: z.boolean().default(false),
  /** Gestionnaires : décident des demandes et reçoivent les avis. Membres de l'organisation uniquement. */
  managerIds: z.array(z.string().uuid()).max(20),
})

// Règles de réservation d'une ressource (propriétaires et administrateurs).
// Sans gestionnaire désigné, ce sont les propriétaires et administrateurs qui décident des demandes.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'resourceId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  const b = await parseBody(event, Body)
  const managerIds = [...new Set(b.managerIds)]
  await withOrg(orgId, async (tx) => {
    const [cur] = await tx`SELECT id FROM resources WHERE id = ${id} FOR UPDATE`
    if (!cur) throw createError({ statusCode: 404, message: 'Ressource introuvable.' })
    if (managerIds.length) {
      const found = await tx`SELECT DISTINCT user_id FROM memberships WHERE org_id = ${orgId} AND user_id = ANY(${managerIds}::uuid[])`
      if (found.length !== managerIds.length) throw createError({ statusCode: 400, message: "Un gestionnaire doit être membre de l'organisation.", data: { field: 'managerIds' } })
    }
    await tx`UPDATE resources SET auto_accept = ${b.autoAccept}, share_level = ${b.shareLevel}, notify_scheduled = ${b.notifyScheduled},
                                  notify_changed = ${b.notifyChanged}, notify_cancelled = ${b.notifyCancelled},
                                  notify_daily = ${b.notifyDaily}, exempt_release = ${b.exemptRelease} WHERE id = ${id}`
    await tx`DELETE FROM resource_managers WHERE resource_id = ${id}`
    if (managerIds.length) await tx`INSERT INTO resource_managers ${tx(managerIds.map(user_id => ({ org_id: orgId, resource_id: id, user_id })))}`
    await audit(tx, { orgId, actorId: user.id, action: 'resource.booking_settings', target: id, meta: { autoAccept: b.autoAccept, shareLevel: b.shareLevel, managers: managerIds.length } })
  })
  return { ok: true }
})
