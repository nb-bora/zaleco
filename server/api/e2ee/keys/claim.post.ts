import { z } from 'zod'

const Body = z.object({ deviceId: z.string().uuid() })

/**
 * Réclame une clé à usage unique de l'appareil d'un interlocuteur pour ouvrir une session.
 * Réservé aux personnes qui partagent une organisation avec le propriétaire de l'appareil.
 * La clé est supprimée atomiquement : deux demandeurs ne reçoivent jamais la même.
 */
export default defineEventHandler(async (event) => {
  const me = await requireUser(event)
  const { deviceId } = await parseBody(event, Body)
  const db = useDb()
  const [dev] = await db`
    SELECT d.id, d.user_id, d.identity_key, d.signing_key FROM e2ee_devices d
     WHERE d.id = ${deviceId} AND d.revoked_at IS NULL
       AND EXISTS (SELECT 1 FROM memberships m1 JOIN memberships m2 ON m2.org_id = m1.org_id
                    WHERE m1.user_id = ${me.id} AND m2.user_id = d.user_id)`
  if (!dev) throw createError({ statusCode: 404, message: 'Appareil introuvable.' })
  const [k] = await db`
    DELETE FROM e2ee_one_time_keys
     WHERE (device_id, key_id) = (SELECT device_id, key_id FROM e2ee_one_time_keys WHERE device_id = ${deviceId} ORDER BY key_id LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING key_id, key, signature`
  if (!k) throw createError({ statusCode: 409, message: 'Votre interlocuteur doit rouvrir ZALEKO pour renouveler ses clés, puis réessayez.', data: { code: 'NO_ONE_TIME_KEY' } })
  return { deviceId, identityKey: dev.identity_key, signingKey: dev.signing_key, key: { id: k.key_id, key: k.key, signature: k.signature } }
})
