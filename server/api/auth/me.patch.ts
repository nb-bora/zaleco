import { z } from 'zod'
import { isValidTimeZone } from '../../../shared/utils/timezone'

// Profil : nom affiché, fuseau horaire, confidentialité (statut en ligne, confirmations de lecture). Au moins un champ est requis.
const Body = z.object({
  displayName: z.string().trim().min(1, 'Nom requis').max(80).optional(),
  timezone: z.string().refine(isValidTimeZone, { message: 'Fuseau horaire inconnu.' }).optional(),
  sharePresence: z.boolean().optional(),
  shareReceipts: z.boolean().optional(),
}).refine(b => Object.values(b).some(v => v !== undefined), { message: 'Rien à modifier.' })

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await parseBody(event, Body)
  const db = useDb()
  if (body.displayName !== undefined) await db`UPDATE users SET display_name = ${body.displayName} WHERE id = ${user.id}`
  if (body.timezone !== undefined) await db`UPDATE users SET timezone = ${body.timezone} WHERE id = ${user.id}`
  if (body.sharePresence !== undefined) await db`UPDATE users SET share_presence = ${body.sharePresence} WHERE id = ${user.id}`
  if (body.shareReceipts !== undefined) await db`UPDATE users SET share_receipts = ${body.shareReceipts} WHERE id = ${user.id}`
  return { ok: true, timezone: body.timezone ?? user.timezone, sharePresence: body.sharePresence ?? user.sharePresence, shareReceipts: body.shareReceipts ?? user.shareReceipts }
})
