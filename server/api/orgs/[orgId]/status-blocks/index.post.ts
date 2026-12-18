import { z } from 'zod'

const Body = z.object({
  kind: z.enum(['ooo', 'focus']),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  message: z.string().trim().max(200).nullish(),
}).refine(b => Date.parse(b.endsAt) > Date.parse(b.startsAt), { message: 'La fin doit suivre le début.' })
  .refine(b => Date.parse(b.endsAt) - Date.parse(b.startsAt) <= 366 * 86_400_000, { message: 'Une absence dure un an au plus.' })
  .refine(b => Date.parse(b.endsAt) > Date.now(), { message: 'Cette période est déjà passée.' })

const MAX_ACTIVE = 100

// Programme un statut : « absent du bureau » ou « temps de concentration ». Ces périodes comptent comme occupées dans les disponibilités.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  const b = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    const [n] = await tx`SELECT count(*)::int AS n FROM user_status_blocks WHERE user_id = ${user.id} AND ends_at > now()`
    if (n!.n >= MAX_ACTIVE) throw createError({ statusCode: 409, message: `Vous avez déjà ${MAX_ACTIVE} statuts programmés.` })
    const [r] = await tx`INSERT INTO user_status_blocks (org_id, user_id, kind, starts_at, ends_at, message)
                         VALUES (${orgId}, ${user.id}, ${b.kind}, ${b.startsAt}, ${b.endsAt}, ${b.message || null}) RETURNING id`
    setResponseStatus(event, 201)
    return { id: r!.id as string }
  })
})
