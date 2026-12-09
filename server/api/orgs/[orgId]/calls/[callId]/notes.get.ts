// Ordre du jour et compte rendu d'une réunion. Lus par l'organisateur, les co-organisateurs, les administrateurs,
// les invités et les participants de la discussion liée ; écrits seulement par les organisateurs (voir notes.put.ts).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user, role } = await requireMember(event, orgId)
  const manager = role === 'owner' || role === 'admin'

  return withOrg(orgId, async (tx) => {
    const [c] = await tx`
      SELECT c.* FROM calls c
       WHERE c.id = ${callId}
         AND (${manager} OR c.created_by = ${user.id} OR ${user.id}::uuid = ANY(c.co_hosts)
              OR EXISTS (SELECT 1 FROM call_invitees i WHERE i.call_id = c.id AND i.user_id = ${user.id})
              OR (c.conversation_id IS NOT NULL AND EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.conversation_id AND m.user_id = ${user.id})))`
    if (!c) throw createError({ statusCode: 404, message: 'Réunion introuvable.' })
    const at = c.scheduled_at ? new Date(c.scheduled_at as string) : null
    return {
      agenda: (c.agenda as string | null) ?? null,
      minutes: (c.minutes as string | null) ?? null,
      minutesUpdatedAt: c.minutes_updated_at ? new Date(c.minutes_updated_at as string).toISOString() : null,
      canEdit: isCallHost(c, user.id, role),
      cancelled: !!c.cancelled_at,
      ended: !!c.ended_at,
      // Une réunion sans date (instantanée) est considérée comme commencée.
      started: !at || !!c.ended_at || at.getTime() <= Date.now(),
    }
  })
})
