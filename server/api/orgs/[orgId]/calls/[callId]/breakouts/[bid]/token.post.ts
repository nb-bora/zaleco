// Jeton d'entrée dans UNE salle de groupe. Accordé si les salles sont ouvertes et que l'utilisateur y est assigné,
// ou en choix libre, ou s'il est organisateur (qui peut rendre visite à toutes les salles).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const bid = uuidParam(event, 'bid')
  const { user, role } = await requireMember(event, orgId)
  const { publicUrl } = livekitConfig()
  const out = await withOrg(orgId, async (tx) => {
    const call = await loadJoinableCall(tx, callId, user.id)
    const host = isCallHost(call, user.id, role)
    assertStarted(call, host)
    // Une personne retirée ou en attente de la salle principale n'entre pas non plus dans une salle de groupe.
    if (await admitToRoom(tx, call, user.id, host) !== 'admitted') throw createError({ statusCode: 403, message: "Vous devez d'abord être admis(e) dans la réunion principale.", data: { code: 'NOT_ADMITTED' } })
    await settleBreakouts(tx, callId)
    const [c] = await tx`SELECT breakouts_status, breakouts_self_select FROM calls WHERE id = ${callId}`
    if (c!.breakouts_status !== 'open') throw createError({ statusCode: 409, message: "Les salles de groupe ne sont pas ouvertes.", data: { code: 'BREAKOUTS_CLOSED' } })
    const [b] = await tx`SELECT id, name FROM call_breakouts WHERE id = ${bid} AND call_id = ${callId}`
    if (!b) throw createError({ statusCode: 404, message: 'Salle introuvable.' })
    const [mine] = await tx`SELECT breakout_id FROM call_breakout_members WHERE call_id = ${callId} AND user_id = ${user.id}`
    if (!host && mine?.breakout_id !== bid) {
      if (!c!.breakouts_self_select) throw createError({ statusCode: 403, message: "Vous n'êtes pas assigné(e) à cette salle." })
      await tx`INSERT INTO call_breakout_members (org_id, call_id, breakout_id, user_id) VALUES (${orgId}, ${callId}, ${bid}, ${user.id})
               ON CONFLICT (call_id, user_id) DO UPDATE SET breakout_id = EXCLUDED.breakout_id`
    }
    return { call, host, breakout: { id: b.id as string, name: b.name as string } }
  })
  return {
    url: publicUrl,
    token: await roomToken(breakoutRoomId(callId, bid), user, out.host, policyOf(out.call)),
    call: toCall(out.call),
    me: { id: user.id, name: user.displayName, host: out.host },
    breakout: out.breakout,
  }
})
