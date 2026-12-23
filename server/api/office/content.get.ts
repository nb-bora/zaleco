import { Readable } from 'node:stream'

// Donne au serveur de documents le contenu d'UNE version, sur présentation d'un jeton signé et limité dans le temps (pas de session).
export default defineEventHandler(async (event) => {
  const o = requireOffice()
  const c = readUrlToken(getQuery(event).t, 'content', o.secret)
  if (!c) throw createError({ statusCode: 403, message: 'Lien invalide ou expiré' })
  const [v] = await withOrg(c.org, tx => tx`SELECT size FROM drive_versions WHERE id = ${c.version} AND item_id = ${c.item} AND status = 'ready'`)
  if (!v) throw createError({ statusCode: 404, message: 'Introuvable' })
  const size = Number(v.size)
  setResponseHeaders(event, { 'Content-Type': 'application/octet-stream', 'Content-Length': size, 'Content-Disposition': 'attachment', 'X-Content-Type-Options': 'nosniff' })
  return sendStream(event, Readable.from(readRange(c.org, c.version, 0, size - 1)))
})
