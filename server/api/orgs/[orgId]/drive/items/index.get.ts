import { z } from 'zod'

const Query = z.object({
  view: z.enum(['mine', 'shared', 'trash']).default('mine'),
  parent: z.string().uuid().optional(),
  q: z.string().trim().max(100).optional(),
})
const likeEscape = (s: string) => s.replace(/[\\%_]/g, c => `\\${c}`)
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

// Contenu d'un dossier (parent), d'une vue (mes fichiers, partagés avec moi, corbeille) ou résultats de recherche (q).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const { view, parent, q } = parseQuery(event, Query)
  const me = user.id
  return withOrg(orgId, async (tx) => {
    // Éléments partagés directement avec la personne (nominativement, par un groupe ou avec toute l'organisation).
    const sharedWithMe = tx`EXISTS (SELECT 1 FROM drive_shares s WHERE s.item_id = i.id AND (s.everyone OR s.user_id = ${me}
                              OR s.group_id IN (SELECT m.group_id FROM calendar_group_members m WHERE m.user_id = ${me})))`
    if (q) {
      const like = `%${likeEscape(fold(q))}%`
      const items = await listItems(tx, me, tx`
        lower(regexp_replace(normalize(i.name, NFD), ${'[\u0300-\u036f]'}, '', 'g')) LIKE ${like}
        AND i.trashed_at IS NULL AND drive_role(i.id, ${me}) > 0 AND NOT drive_trashed(i.id)`, tx`i.updated_at DESC`, 100)
      return { folder: null, path: [], items }
    }
    if (parent) {
      const f = await requireItem(tx, parent, me)
      if (f.kind !== 'folder') driveNotFound()
      const [folder, trail, items] = [await driveItem(tx, parent, me), await drivePath(tx, parent, me), await listItems(tx, me, tx`i.parent_id = ${parent} AND i.trashed_at IS NULL`)]
      return { folder, path: trail.path, mine: trail.mine, items }
    }
    if (view === 'trash') {
      await sweepDrive(tx)
      const items = await listItems(tx, me, tx`i.trashed_at IS NOT NULL AND (i.trashed_by = ${me} OR drive_role(i.id, ${me}) = ${OWNER}) AND drive_role(i.id, ${me}) > 0`, tx`i.trashed_at DESC`)
      return { folder: null, path: [], items }
    }
    if (view === 'shared') {
      // Seulement le plus haut élément accessible : le contenu d'un dossier partagé s'ouvre depuis ce dossier.
      const items = await listItems(tx, me, tx`i.owner_id <> ${me} AND i.trashed_at IS NULL AND ${sharedWithMe} AND NOT drive_trashed(i.id)
        AND (i.parent_id IS NULL OR drive_role(i.parent_id, ${me}) = 0)`)
      return { folder: null, path: [], items }
    }
    // Racine : mes éléments sans dossier, et ceux que j'ai déposés dans un dossier auquel je n'ai plus accès (sinon ils seraient introuvables).
    const items = await listItems(tx, me, tx`i.owner_id = ${me} AND i.trashed_at IS NULL
      AND (i.parent_id IS NULL OR (drive_role(i.parent_id, ${me}) = 0 AND NOT drive_trashed(i.id)))`)
    return { folder: null, path: [], items }
  })
})
