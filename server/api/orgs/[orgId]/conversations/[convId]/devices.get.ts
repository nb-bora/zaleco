// Appareils de chiffrement actifs des participants de la conversation (clés publiques uniquement).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const convId = uuidParam(event, 'convId')
  const { user } = await requireMember(event, orgId)
  const members = await withOrg(orgId, async (tx) => {
    await assertParticipant(tx, convId, user.id)
    return tx`SELECT user_id FROM conversation_members WHERE conversation_id = ${convId}`
  })
  const ids = members.map(m => m.user_id as string)
  const db = useDb()
  const rows = await db`
    SELECT id, user_id, identity_key, signing_key FROM e2ee_devices
     WHERE user_id IN ${db(ids)} AND revoked_at IS NULL ORDER BY created_at`
  return rows.map(r => ({ userId: r.user_id, deviceId: r.id, identityKey: r.identity_key, signingKey: r.signing_key }))
})
