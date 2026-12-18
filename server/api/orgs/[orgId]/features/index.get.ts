// Équipements de l'organisation (tableau blanc, visioconférence, téléphone, accessibilité…), avec le nombre de ressources qui les portent.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  await requireMember(event, orgId)
  return withOrg(orgId, async tx => (await tx`
    SELECT f.id, f.name, f.kind, (SELECT count(*)::int FROM resource_feature_links l WHERE l.feature_id = f.id) AS resources
      FROM resource_features f ORDER BY f.name`).map(r => ({ id: r.id as string, name: r.name as string, kind: r.kind as string, resources: r.resources as number })))
})
