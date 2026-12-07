import { z } from 'zod'

const Body = z.object({ displayName: z.string().trim().min(1, 'Nom requis').max(80) })

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await parseBody(event, Body)
  await useDb()`UPDATE users SET display_name = ${body.displayName} WHERE id = ${user.id}`
  return { ok: true }
})
