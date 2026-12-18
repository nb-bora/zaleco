// Ferme le rappel de lieu de travail (il peut revenir selon le mode choisi par l'organisation).
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId)
  await withOrg(orgId, tx => tx`
    INSERT INTO user_calendar_prefs (org_id, user_id, wl_dismissed_at) VALUES (${orgId}, ${user.id}, now())
    ON CONFLICT (org_id, user_id) DO UPDATE SET wl_dismissed_at = now()`)
  return { ok: true }
})
