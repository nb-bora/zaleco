import { z } from 'zod'

// Import CSV (envoi { csv } en texte). Tout ou rien : à la moindre erreur, rien n'est écrit et chaque erreur est listée avec sa ligne.
// « Resource Id » vide : création ; identifiant connu : mise à jour ; ne modifiez jamais un identifiant existant (une nouvelle ressource serait créée).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  const { csv } = await parseBody(event, z.object({ csv: z.string().min(1).max(5_000_000) }))
  const out = await withOrg(orgId, async (tx) => {
    const r = await importResources(tx, orgId, csv)
    await audit(tx, { orgId, actorId: user.id, action: 'resource.imported', meta: { created: r.created, updated: r.updated } })
    return r
  })
  return out
})
