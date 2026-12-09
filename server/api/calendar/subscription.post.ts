// Crée ou renouvelle le lien d'abonnement : l'ancien lien cesse aussitôt de fonctionner.
// Le lien complet n'est renvoyé qu'ici ; la base ne garde que son condensat.
export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const token = newFeedToken()
  const [f] = await useDb()`
    INSERT INTO calendar_feeds (user_id, token_hash) VALUES (${user.id}, ${feedHash(token)})
    ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, created_at = now()
    RETURNING created_at`
  return { url: `${appUrl(event)}/api/calendar/${token}`, createdAt: new Date(f.created_at as string).toISOString() }
})
