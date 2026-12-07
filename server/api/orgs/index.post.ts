import { z } from 'zod'

const Body = z.object({ name: z.string().trim().min(1, 'Nom requis').max(80) })

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const body = await parseBody(event, Body)
  const id = await useDb().begin(async (tx) => {
    const [org] = await tx`
      INSERT INTO organizations (name, kind, created_by) VALUES (${body.name}, 'team', ${user.id}) RETURNING id`
    await tx`INSERT INTO memberships (org_id, user_id, role) VALUES (${org!.id}, ${user.id}, 'owner')`
    await audit(tx, { orgId: org!.id, actorId: user.id, action: 'org.create' })
    return org!.id as string
  })
  setResponseStatus(event, 201)
  return { id }
})
