import { z } from 'zod'

const Body = z.object({ mime: z.enum(['video/webm', 'audio/webm']).default('video/webm') })

// Démarre l'enregistrement (organisateur / administrateur). L'enregistrement est produit dans le navigateur de l'organisateur
// (vidéo composite + audio mixé) et envoyé morceau par morceau ; tous les participants voient l'indicateur « Enregistrement ».
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const { mime } = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    const call = await loadJoinableCall(tx, callId, user.id)
    if (!isCallHost(call, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur peut enregistrer la réunion." })
    // Un enregistrement abandonné (onglet fermé, coupure) n'a plus reçu de morceau depuis 2 minutes : on le clôt pour pouvoir en démarrer un autre.
    await tx`UPDATE call_recordings SET status = CASE WHEN chunk_count > 0 THEN 'ready' ELSE 'failed' END, stopped_at = now()
              WHERE call_id = ${callId} AND status = 'recording' AND COALESCE(last_chunk_at, started_at) < now() - interval '2 minutes'`
    try {
      const [r] = await tx.savepoint(sp => sp`
        INSERT INTO call_recordings (org_id, call_id, started_by, mime) VALUES (${orgId}, ${callId}, ${user.id}, ${mime}) RETURNING id, started_at`)
      await audit(tx, { orgId, actorId: user.id, action: 'recording.started', target: r!.id })
      setResponseStatus(event, 201)
      return { id: r!.id as string, startedAt: r!.started_at as string }
    } catch (e: any) {
      if (e?.code === '23505') throw createError({ statusCode: 409, message: 'Un enregistrement est déjà en cours.', data: { code: 'ALREADY_RECORDING' } })
      throw e
    }
  })
})
