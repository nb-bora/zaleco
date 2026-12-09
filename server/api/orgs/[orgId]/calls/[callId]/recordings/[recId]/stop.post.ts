import { z } from 'zod'

const Body = z.object({ durationMs: z.number().int().min(0).max(24 * 3600_000).optional() })

// Termine l'enregistrement. Seuls les morceaux consécutifs depuis le début sont conservés : un trou ne peut pas produire un fichier corrompu.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const recId = uuidParam(event, 'recId')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    const [call] = await tx`SELECT * FROM calls WHERE id = ${callId}`
    const [r] = await tx`SELECT started_by, status FROM call_recordings WHERE id = ${recId} AND call_id = ${callId} FOR UPDATE`
    if (!call || !r) throw createError({ statusCode: 404, message: 'Enregistrement introuvable.' })
    if (r.started_by !== user.id && !isCallHost(call, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur peut arrêter l'enregistrement." })
    if (r.status !== 'recording') return { status: r.status as string }
    const sizes = await tx`SELECT n, octet_length(data) AS len FROM call_recording_chunks WHERE recording_id = ${recId} ORDER BY n`
    let count = 0
    let bytes = 0
    for (const s of sizes) { if (s.n !== count) break; count++; bytes += Number(s.len) }
    if (count < sizes.length) await tx`DELETE FROM call_recording_chunks WHERE recording_id = ${recId} AND n >= ${count}`
    const status = count > 0 ? 'ready' : 'failed'
    await tx`UPDATE call_recordings SET status = ${status}, stopped_at = now(), size = ${bytes}, chunk_count = ${count}, duration_ms = ${body.durationMs ?? null} WHERE id = ${recId}`
    await audit(tx, { orgId, actorId: user.id, action: 'recording.stopped', target: recId, meta: { status, bytes } })
    return { status }
  })
})
