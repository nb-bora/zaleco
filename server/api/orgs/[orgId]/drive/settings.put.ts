import { z } from 'zod'

const Body = z.object({ memberLimit: z.number().int().min(1024 * 1024).nullable() })

// Limite de stockage par personne (propriétaires et administrateurs). N'efface jamais rien : elle bloque seulement les nouveaux envois.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  const { memberLimit } = await parseBody(event, Body)
  if (memberLimit && memberLimit > orgQuotaBytes()) attachmentError(400, 'ABOVE_ORG', 'La limite par personne ne peut pas dépasser l\'espace de l\'organisation.')
  await withOrg(orgId, async (tx) => {
    await tx`INSERT INTO drive_settings (org_id, member_quota_bytes) VALUES (${orgId}, ${memberLimit}) ON CONFLICT (org_id) DO UPDATE SET member_quota_bytes = EXCLUDED.member_quota_bytes`
    await audit(tx, { orgId, actorId: user.id, action: 'drive.settings', meta: { memberLimit } })
  })
  return { ok: true, memberLimit }
})
