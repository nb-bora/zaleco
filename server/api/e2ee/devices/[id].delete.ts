export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = uuidParam(event, 'id')
  const db = useDb()
  await db.begin(async (tx) => {
    await tx`UPDATE e2ee_devices SET revoked_at = now() WHERE id = ${id} AND user_id = ${user.id} AND revoked_at IS NULL`
    await tx`DELETE FROM e2ee_one_time_keys WHERE device_id = ${id} AND EXISTS (SELECT 1 FROM e2ee_devices WHERE id = ${id} AND user_id = ${user.id})`
  })
  return { ok: true }
})
