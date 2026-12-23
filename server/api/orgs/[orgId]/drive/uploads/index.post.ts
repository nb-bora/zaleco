import { z } from 'zod'
import { DRIVE_CHUNK_BYTES, DRIVE_MAX_FILE_BYTES, driveSize } from '../../../../../../shared/utils/drive'

const Body = z.object({
  name: z.string().max(500),
  size: z.number().int().min(0),
  parentId: z.string().uuid().nullish(),
  /** Si un élément porte déjà ce nom : demander (409), garder les deux, ou ajouter une version au fichier existant. */
  mode: z.enum(['ask', 'rename', 'replace']).default('ask'),
})
const UPLOADS_PER_HOUR = 600

// Ouvre un envoi : vérifie le nom, les droits et le quota, et réserve la place. Les octets suivent en morceaux.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const b = await parseBody(event, Body)
  const name = cleanFileName(b.name)
  assertAllowedType(name)
  const parentId = b.parentId ?? null
  if (!b.size) attachmentError(400, 'EMPTY_FILE', 'Ce fichier est vide.')
  if (b.size > DRIVE_MAX_FILE_BYTES) attachmentError(413, 'TOO_BIG', `Ce fichier dépasse la taille maximale (${driveSize(DRIVE_MAX_FILE_BYTES)}).`)

  const uploadId = await withOrg(orgId, async (tx) => {
    await lockDrive(tx, orgId)
    await sweepDrive(tx)
    await requireTargetFolder(tx, parentId, user.id)
    const same = await itemNamed(tx, parentId, user.id, name)
    if (same && (b.mode === 'ask' || (b.mode === 'replace' && same.kind === 'folder'))) nameTaken(same)
    if (same && b.mode === 'replace') await requireItem(tx, same.id, user.id, EDITOR)

    const [recent] = await tx`SELECT count(*)::int AS n FROM drive_versions WHERE created_by = ${user.id} AND created_at > now() - interval '1 hour'`
    if (recent!.n >= UPLOADS_PER_HOUR) attachmentError(429, 'RATE_LIMIT', 'Trop de fichiers envoyés en peu de temps. Réessayez dans un moment.')
    const u = await driveUsage(tx, orgId, user.id)
    if (u.used + b.size > u.limit) attachmentError(507, 'ORG_QUOTA', `L'espace de l'organisation est plein (${driveSize(u.limit)}). Videz la corbeille ou supprimez des fichiers.`)
    if (u.memberLimit && u.mine + b.size > u.memberLimit) attachmentError(507, 'MEMBER_QUOTA', `Vous avez atteint votre limite de stockage (${driveSize(u.memberLimit)}).`)

    const target = { parentId, name, mode: b.mode }
    const [v] = await tx`INSERT INTO drive_versions (org_id, size, target, created_by) VALUES (${orgId}, ${b.size}, ${tx.json(target)}, ${user.id}) RETURNING id`
    return v!.id as string
  })
  setResponseStatus(event, 201)
  return { uploadId, chunkBytes: DRIVE_CHUNK_BYTES }
})
