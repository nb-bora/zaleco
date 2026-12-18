// Agendas de groupe : droits de consultation et de rattachement d'une réunion.
import type { Tx } from './db'

export const MAX_GROUPS_PER_USER = 60
export const MAX_GROUP_MEMBERS = 500

export interface GroupAccess { exists: boolean, member: boolean, manager: boolean, visibility: 'org' | 'members', admin: boolean }

/** Droits de la personne sur un groupe : les administrateurs gèrent tous les groupes ; un groupe « members » n'est visible que de ses membres. */
export async function groupAccess(tx: Tx, groupId: string, userId: string, role: string): Promise<GroupAccess> {
  const [g] = await tx`SELECT visibility FROM calendar_groups WHERE id = ${groupId}`
  if (!g) return { exists: false, member: false, manager: false, visibility: 'members', admin: false }
  const [m] = await tx`SELECT role FROM calendar_group_members WHERE group_id = ${groupId} AND user_id = ${userId}`
  const admin = role !== 'member'
  return { exists: true, member: !!m, manager: admin || m?.role === 'manager', visibility: g.visibility as 'org' | 'members', admin }
}

export const canSeeGroup = (a: GroupAccess) => a.exists && (a.admin || a.member || a.visibility === 'org')

/** Lève 404 si le groupe n'est pas visible (on ne révèle pas l'existence d'un groupe privé), 403 si on ne peut pas y rattacher de réunion. */
export async function assertCanUseGroup(tx: Tx, groupId: string, userId: string, role: string) {
  const a = await groupAccess(tx, groupId, userId, role)
  if (!canSeeGroup(a)) throw createError({ statusCode: 404, message: 'Agenda de groupe introuvable.', data: { field: 'groupId' } })
  if (!a.admin && !a.member) throw createError({ statusCode: 403, message: 'Seuls les membres du groupe peuvent y ajouter une réunion.', data: { field: 'groupId' } })
}
