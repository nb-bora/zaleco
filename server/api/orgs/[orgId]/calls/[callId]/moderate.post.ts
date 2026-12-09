// Modération par l'organisateur (ou un administrateur de l'organisation) :
// couper le micro (un ou tous), admettre / refuser une personne en attente, tout admettre,
// retirer un participant (de la réunion et de ses salles de groupe), verrouiller la réunion, activer la salle d'attente.
// Un participant coupé ne peut pas être rallumé à distance : il reprend lui-même la parole, comme dans Meet.
import { z } from 'zod'
import { RoomServiceClient, TrackType } from 'livekit-server-sdk'

const Id = z.string().uuid()
const Body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('mute'), userId: Id }),
  z.object({ action: z.literal('mute-all') }),
  z.object({ action: z.literal('admit'), userId: Id }),
  z.object({ action: z.literal('admit-all') }),
  z.object({ action: z.literal('deny'), userId: Id }),
  z.object({ action: z.literal('remove'), userId: Id }),
  z.object({ action: z.literal('lock'), enabled: z.boolean() }),
  z.object({ action: z.literal('waiting-room'), enabled: z.boolean() }),
])

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const body = await parseBody(event, Body)

  const call = await withOrg(orgId, async (tx) => {
    const c = await loadJoinableCall(tx, callId, user.id)
    if (c.ended_at) throw createError({ statusCode: 409, message: 'La réunion est terminée.' })
    if (!isCallHost(c, user.id, role)) throw createError({ statusCode: 403, message: "Seul l'organisateur peut modérer la réunion." })
    if ('userId' in body && body.userId === user.id) throw createError({ statusCode: 400, message: 'Cette action ne peut pas vous viser.' })
    return c
  })

  const { key, secret, serverUrl } = livekitConfig()
  const lk = new RoomServiceClient(serverUrl.replace(/^ws/, 'http'), key, secret)
  const muteOne = async (identity: string) => {
    const p = await lk.getParticipant(call.id, identity).catch(() => null)
    for (const t of p?.tracks ?? []) {
      if (t.type === TrackType.AUDIO && !t.muted) await lk.mutePublishedTrack(call.id, identity, t.sid, true).catch(() => {})
    }
  }

  let affected = 0
  switch (body.action) {
    case 'mute':
      await muteOne(body.userId)
      affected = 1
      break
    case 'mute-all': {
      const others = (await lk.listParticipants(call.id).catch(() => [])).filter(p => p.identity !== user.id)
      await Promise.all(others.map(p => muteOne(p.identity)))
      affected = others.length
      break
    }
    case 'admit':
    case 'deny': {
      const status = body.action === 'admit' ? 'admitted' : 'denied'
      affected = await withOrg(orgId, async (tx) => {
        const r = await tx`UPDATE call_admissions SET status = ${status}, decided_at = now() WHERE call_id = ${callId} AND user_id = ${body.userId} AND status = 'waiting' RETURNING user_id`
        return r.length
      })
      break
    }
    case 'admit-all':
      affected = await withOrg(orgId, async (tx) => {
        const r = await tx`UPDATE call_admissions SET status = 'admitted', decided_at = now() WHERE call_id = ${callId} AND status = 'waiting' RETURNING user_id`
        return r.length
      })
      break
    case 'remove': {
      await withOrg(orgId, tx => tx`INSERT INTO call_admissions (org_id, call_id, user_id, status, decided_at) VALUES (${orgId}, ${callId}, ${body.userId}, 'removed', now())
        ON CONFLICT (call_id, user_id) DO UPDATE SET status = 'removed', decided_at = now()`)
      // Retrait de la réunion et de toutes ses salles de groupe.
      const breakouts = await withOrg(orgId, tx => tx`SELECT id FROM call_breakouts WHERE call_id = ${callId}`)
      for (const id of [call.id as string, ...breakouts.map(b => breakoutRoomId(callId, b.id as string))]) {
        await lk.removeParticipant(id, body.userId).catch(() => {})
      }
      affected = 1
      break
    }
    case 'lock':
      await withOrg(orgId, tx => tx`UPDATE calls SET locked = ${body.enabled} WHERE id = ${callId}`)
      affected = 1
      break
    case 'waiting-room':
      await withOrg(orgId, tx => tx`UPDATE calls SET waiting_room = ${body.enabled} WHERE id = ${callId}`)
      affected = 1
      break
  }
  await withOrg(orgId, tx => audit(tx, { orgId, actorId: user.id, action: `call.${body.action}`, target: callId }))
  return { ok: true, affected }
})
