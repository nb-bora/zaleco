// Fichier agenda (.ics) d'une réunion planifiée : organisateur, invités et participants de la discussion liée.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user } = await requireMember(event, orgId)
  const out = await withOrg(orgId, async (tx) => {
    const [c] = await tx`
      SELECT c.* FROM calls c
       WHERE c.id = ${callId} AND c.scheduled_at IS NOT NULL
         AND (c.created_by = ${user.id}
              OR EXISTS (SELECT 1 FROM call_invitees i WHERE i.call_id = c.id AND i.user_id = ${user.id})
              OR (c.conversation_id IS NOT NULL AND EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.conversation_id AND m.user_id = ${user.id})))`
    if (!c) throw createError({ statusCode: 404, message: 'Réunion introuvable.' })
    const organizer = await personById(tx, c.created_by)
    return { c: c as unknown as MeetingRow, organizer, cancelled: !!c.cancelled_at }
  })
  const me = await personById(useDb() as any, user.id)
  setResponseHeaders(event, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="reunion-${out.c.code}.ics"` })
  return icsOf(out.c, meetingUrl(event, orgId, out.c.code), out.organizer, [me], out.cancelled ? 'CANCEL' : 'REQUEST')
})
