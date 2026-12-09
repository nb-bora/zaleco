// Refuse une invitation adressée à l'adresse du compte connecté (compte vérifié exigé par requireUser).
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const id = uuidParam(event, 'id')
  const r = await withInvite({ email: user.email }, async (tx) => {
    await expireStale(tx)
    return await answerInvitation(tx, id, user, false)
  })
  if (!r) throw createError({ statusCode: 410, message: 'Cette invitation n\'est plus valable (expirée, annulée ou déjà traitée).', data: { code: 'NOT_PENDING' } })
  notifyInviter(event, r, user.displayName, false)
  return { ok: true, orgId: r.orgId }
})
