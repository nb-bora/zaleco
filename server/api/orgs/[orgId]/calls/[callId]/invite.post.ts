import { z } from 'zod'

const Body = z.object({ userIds: z.array(z.string().uuid()).min(1).max(20) })
const MAX_INVITES_PER_CALL = 50

// Invite des membres de l'organisation à une réunion : e-mail avec lien et code.
// Seuls les membres de l'organisation (et, pour un appel lancé depuis une discussion, ses participants) sont invitables.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const callId = uuidParam(event, 'callId')
  const { user } = await requireMember(event, orgId)
  const { userIds } = await parseBody(event, Body)

  const { call, targets } = await withOrg(orgId, async (tx) => {
    const call = await loadJoinableCall(tx, callId, user.id)
    const [{ n }] = await tx`SELECT count(*)::int AS n FROM audit_log WHERE org_id = ${orgId} AND action = 'call.invite' AND target = ${callId}` as unknown as [{ n: number }]
    if (n + userIds.length > MAX_INVITES_PER_CALL) throw createError({ statusCode: 429, message: 'Trop d\'invitations pour cette réunion.' })
    const rows = await tx`
      SELECT u.id, u.email, u.display_name
        FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.org_id = ${orgId} AND m.user_id = ANY(${userIds}) AND m.user_id <> ${user.id}
         AND (${call.conversation_id}::uuid IS NULL OR EXISTS (
               SELECT 1 FROM conversation_members cm WHERE cm.conversation_id = ${call.conversation_id} AND cm.user_id = u.id))`
    for (const t of rows) await audit(tx, { orgId, actorId: user.id, action: 'call.invite', target: callId, meta: { invitee: t.id } })
    return { call, targets: rows }
  })

  const url = `${appUrl(event)}/appel/${orgId}/${call.code}`
  for (const t of targets)
    runAfterResponse(event, sendMail(t.email, mails.meetingInvite(t.display_name, user.displayName, call.title ?? null, call.code, url), { userId: t.id, template: 'meeting_invite' }))
  return { invited: targets.length }
})
