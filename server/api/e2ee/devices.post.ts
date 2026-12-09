import { z } from 'zod'

const b64 = z.string().regex(/^[A-Za-z0-9+/]{20,100}$/)
const OneTimeKey = z.object({ id: z.string().min(1).max(32), key: b64, signature: z.string().min(40).max(120) })
const Body = z.object({
  identityKey: b64,
  signingKey: b64,
  selfSignature: z.string().min(40).max(120),
  oneTimeKeys: z.array(OneTimeKey).min(1).max(100),
})

const MAX_DEVICES = 10

/** Enregistre l'appareil (navigateur) de l'utilisateur et ses premières clés à usage unique. */
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await parseBody(event, Body)
  if (!verifyEd25519(body.signingKey, deviceSignedText(body.identityKey), body.selfSignature))
    throw createError({ statusCode: 400, message: 'Signature de l\'appareil invalide.' })
  if (body.oneTimeKeys.some(k => !verifyEd25519(body.signingKey, keySignedText(k.key), k.signature)))
    throw createError({ statusCode: 400, message: 'Signature de clé invalide.' })

  const db = useDb()
  const [{ n }] = await db`SELECT count(*)::int AS n FROM e2ee_devices WHERE user_id = ${user.id} AND revoked_at IS NULL` as [{ n: number }]
  if (n >= MAX_DEVICES) throw createError({ statusCode: 409, message: 'Trop d\'appareils actifs. Révoquez-en un d\'abord.' })

  const deviceId = await db.begin(async (tx) => {
    const [d] = await tx`
      INSERT INTO e2ee_devices (user_id, identity_key, signing_key)
      VALUES (${user.id}, ${body.identityKey}, ${body.signingKey}) RETURNING id`
    await tx`INSERT INTO e2ee_one_time_keys ${tx(body.oneTimeKeys.map(k => ({ device_id: d!.id, key_id: k.id, key: k.key, signature: k.signature })))}`
    return d!.id as string
  })
  setResponseStatus(event, 201)
  return { deviceId }
})
