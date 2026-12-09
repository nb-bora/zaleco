export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  await useDb()`DELETE FROM user_avatars WHERE user_id = ${user.id}`
  return { ok: true }
})
