import { z } from 'zod'

const b64 = z.string().regex(/^[A-Za-z0-9+/]{20,100}$/)
const Body = z.object({
  oneTimeKeys: z.array(z.object({ id: z.string().min(1).max(32), key: b64, signature: z.string().min(40).max(120) })).min(1).max(100),
})
const MAX_STOCK = 200

/** Réapprovisionne les clés à usage unique d'un appareil de l'utilisateur. */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = uuidParam(event, 'id')
  const body = await parseBody(event, Body)
  const db = useDb()
  const [dev] = await db`SELECT signing_key FROM e2ee_devices WHERE id = ${id} AND user_id = ${user.id} AND revoked_at IS NULL`
  if (!dev) throw createError({ statusCode: 404, message: 'Appareil inconnu ou révoqué.' })
  if (body.oneTimeKeys.some(k => !verifyEd25519(dev.signing_key, keySignedText(k.key), k.signature)))
    throw createError({ statusCode: 400, message: 'Signature de clé invalide.' })
  const [{ n }] = await db`SELECT count(*)::int AS n FROM e2ee_one_time_keys WHERE device_id = ${id}` as [{ n: number }]
  if (n + body.oneTimeKeys.length > MAX_STOCK) throw createError({ statusCode: 409, message: 'Stock de clés déjà suffisant.' })
  await db`INSERT INTO e2ee_one_time_keys ${db(body.oneTimeKeys.map(k => ({ device_id: id, key_id: k.id, key: k.key, signature: k.signature })))} ON CONFLICT DO NOTHING`
  const [{ remaining }] = await db`SELECT count(*)::int AS remaining FROM e2ee_one_time_keys WHERE device_id = ${id}` as [{ remaining: number }]
  return { remaining }
})
