// Supprime un enregistrement (organisateur / administrateur) : le contenu est effacé, la trace d'audit reste.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const recId = uuidParam(event, 'recId')
  const { user, role } = await requireMember(event, orgId)
  return withOrg(orgId, async (tx) => {
    const [call] = await tx`SELECT * FROM calls WHERE id = ${callId}`
    if (!call || !isCallHost(call, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur peut supprimer l'enregistrement." })
    const [r] = await tx`SELECT status FROM call_recordings WHERE id = ${recId} AND call_id = ${callId} AND deleted_at IS NULL FOR UPDATE`
    if (!r) throw createError({ statusCode: 404, message: 'Enregistrement introuvable.' })
    if (r.status === 'recording') throw createError({ statusCode: 409, message: "Arrêtez d'abord l'enregistrement." })
    await tx`DELETE FROM call_recording_chunks WHERE recording_id = ${recId}`
    await tx`UPDATE call_recordings SET deleted_at = now(), size = 0, chunk_count = 0 WHERE id = ${recId}`
    await audit(tx, { orgId, actorId: user.id, action: 'recording.deleted', target: recId })
    return { ok: true }
  })
})
