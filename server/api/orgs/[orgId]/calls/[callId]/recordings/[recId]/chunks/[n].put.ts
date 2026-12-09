// Reçoit un morceau de l'enregistrement. Idempotent : renvoyer le même numéro (nouvel essai) n'ajoute rien.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const recId = uuidParam(event, 'recId')
  const n = Number(getRouterParam(event, 'n'))
  if (!Number.isInteger(n) || n < 0 || n > 100_000) throw createError({ statusCode: 400, message: 'Numéro de morceau invalide.' })
  const { user } = await requireMember(event, orgId)
  const body = await readRawBody(event, false)
  if (!body?.length) throw createError({ statusCode: 400, message: 'Morceau vide.' })
  if (body.length > MAX_CHUNK_BYTES) throw createError({ statusCode: 413, message: 'Morceau trop gros.' })

  return withOrg(orgId, async (tx) => {
    const [r] = await tx`SELECT started_by, status, size FROM call_recordings WHERE id = ${recId} AND call_id = ${callId} FOR UPDATE`
    if (!r || r.started_by !== user.id) throw createError({ statusCode: 404, message: 'Enregistrement introuvable.' })
    if (r.status !== 'recording') throw createError({ statusCode: 409, message: "L'enregistrement est terminé.", data: { code: 'RECORDING_CLOSED' } })
    if (Number(r.size) + body.length > MAX_RECORDING_BYTES) throw createError({ statusCode: 413, message: "Limite d'un enregistrement atteinte (1 Go).", data: { code: 'RECORDING_TOO_BIG' } })
    const ins = await tx`INSERT INTO call_recording_chunks (org_id, recording_id, n, data) VALUES (${orgId}, ${recId}, ${n}, ${body}) ON CONFLICT DO NOTHING RETURNING n`
    if (ins.length) await tx`UPDATE call_recordings SET size = size + ${body.length}, chunk_count = chunk_count + 1, last_chunk_at = now() WHERE id = ${recId}`
    else await tx`UPDATE call_recordings SET last_chunk_at = now() WHERE id = ${recId}`
    return { ok: true, duplicate: !ins.length }
  })
})
