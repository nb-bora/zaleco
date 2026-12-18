import { z } from 'zod'

const Body = z.object({
  /** Libérer les salles quand tous les invités ont décliné (désactivé par défaut : c'est une action automatique). */
  releaseUnused: z.boolean(),
  /** Remplacer une salle refusée pour conflit par une salle équivalente. */
  autoreplace: z.boolean(),
})

// Réglages d'agenda de l'organisation (propriétaires et administrateurs).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  const b = await parseBody(event, Body)
  await withOrg(orgId, async (tx) => {
    await tx`INSERT INTO calendar_settings (org_id, release_unused, autoreplace, updated_by) VALUES (${orgId}, ${b.releaseUnused}, ${b.autoreplace}, ${user.id})
             ON CONFLICT (org_id) DO UPDATE SET release_unused = EXCLUDED.release_unused, autoreplace = EXCLUDED.autoreplace, updated_at = now(), updated_by = EXCLUDED.updated_by`
    await audit(tx, { orgId, actorId: user.id, action: 'calendar.settings', meta: b })
  })
  return b
})
