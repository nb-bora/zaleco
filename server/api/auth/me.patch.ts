import { z } from 'zod'
import { isValidTimeZone } from '../../../shared/utils/timezone'

// Profil : nom affiché et fuseau horaire. Au moins un des deux champs est requis.
const Body = z.object({
  displayName: z.string().trim().min(1, 'Nom requis').max(80).optional(),
  timezone: z.string().refine(isValidTimeZone, { message: 'Fuseau horaire inconnu.' }).optional(),
}).refine(b => b.displayName !== undefined || b.timezone !== undefined, { message: 'Rien à modifier.' })

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await parseBody(event, Body)
  const db = useDb()
  if (body.displayName !== undefined) await db`UPDATE users SET display_name = ${body.displayName} WHERE id = ${user.id}`
  if (body.timezone !== undefined) await db`UPDATE users SET timezone = ${body.timezone} WHERE id = ${user.id}`
  return { ok: true, timezone: body.timezone ?? user.timezone }
})
