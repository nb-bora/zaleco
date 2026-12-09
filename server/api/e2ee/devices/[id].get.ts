// État d'un appareil de l'utilisateur : nombre de clés à usage unique restantes (null/404 si révoqué ou inconnu).
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = uuidParam(event, 'id')
  const [row] = await useDb()`
    SELECT (SELECT count(*)::int FROM e2ee_one_time_keys k WHERE k.device_id = d.id) AS remaining
      FROM e2ee_devices d WHERE d.id = ${id} AND d.user_id = ${user.id} AND d.revoked_at IS NULL`
  if (!row) throw createError({ statusCode: 404, message: 'Appareil inconnu ou révoqué.' })
  return { remaining: row.remaining as number }
})
