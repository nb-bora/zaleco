// Photo d'un utilisateur : visible par lui-même et par les personnes qui partagent une organisation avec lui.
export default defineEventHandler(async (event) => {
  const me = await requireUser(event)
  const id = uuidParam(event, 'id')
  const [row] = await useDb()`
    SELECT a.mime, a.data FROM user_avatars a
     WHERE a.user_id = ${id}
       AND (a.user_id = ${me.id} OR EXISTS (
             SELECT 1 FROM memberships m1 JOIN memberships m2 ON m2.org_id = m1.org_id
              WHERE m1.user_id = ${me.id} AND m2.user_id = ${id}))`
  if (!row) throw createError({ statusCode: 404, message: 'Aucune photo.' })
  setHeader(event, 'Content-Type', row.mime)
  // L'adresse porte ?v=<date de mise à jour> : on peut mettre en cache sans risque d'image périmée.
  setHeader(event, 'Cache-Control', 'private, max-age=86400')
  setHeader(event, 'Content-Security-Policy', "default-src 'none'")
  return send(event, row.data as Buffer)
})
