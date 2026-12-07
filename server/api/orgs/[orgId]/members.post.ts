import { z } from 'zod'

// v0.1 : ajout d'une personne qui possède déjà un compte (aucun envoi d'e-mail : pas de service payant).
const Body = z.object({
  email: z.string().trim().toLowerCase().email('Adresse e-mail invalide').max(254),
  role: z.enum(['admin', 'member']).default('member'),
})

export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  const body = await parseBody(event, Body)
  const db = useDb()
  const [target] = await db`SELECT id, display_name FROM users WHERE email = ${body.email}`
  if (!target)
    throw createError({ statusCode: 404, message: 'Aucun compte ZALEKO avec cette adresse. Demandez-lui de s\'inscrire d\'abord.' })
  const added = await db`
    INSERT INTO memberships (org_id, user_id, role) VALUES (${orgId}, ${target.id}, ${body.role})
    ON CONFLICT DO NOTHING RETURNING user_id`
  if (!added.length) throw createError({ statusCode: 409, message: 'Cette personne est déjà membre' })
  await audit(db, { orgId, actorId: user.id, action: 'member.add', target: target.id, meta: { role: body.role } })
  const [org] = await db`SELECT name FROM organizations WHERE id = ${orgId}`
  runAfterResponse(event, sendMail(body.email, mails.addedToOrg(target.display_name, org!.name, user.displayName, links(event).home), { userId: target.id, template: 'added_to_org' }))
  setResponseStatus(event, 201)
  return { id: target.id, displayName: target.display_name }
})
