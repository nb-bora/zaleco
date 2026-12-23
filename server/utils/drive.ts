import { randomUUID } from 'node:crypto'
import type { Tx } from './db'
import { DRIVE_KEEP_VERSIONS, DRIVE_MAX_DEPTH, DRIVE_TRASH_DAYS, driveNameIssue, driveSize, freeName, roleOfRank, splitName } from '../../shared/utils/drive'
import { OFFICE_MIME } from '../../shared/utils/office'
import { BLOCKED_EXT, attachmentError, classifyUpload } from './attachments'

// Espace « Fichiers » : droits, arborescence, quotas.
// Droits (voir drive_role en SQL) : 1 lecteur, 2 commentateur, 3 éditeur, 4 propriétaire (de l'élément ou d'un dossier parent).
// Les administrateurs de l'organisation n'ont PAS accès aux fichiers privés des membres : ils ne voient que l'espace occupé.
export const VIEWER = 1
export const EDITOR = 3
export const OWNER = 4

const MB = 1024 * 1024
export const orgQuotaBytes = () => Math.max(1, Number(useRuntimeConfig().driveOrgQuotaMb) || 250) * MB

/** Sérialise les changements d'arborescence d'une organisation (noms uniques, pas de boucle, quota exact) jusqu'à la fin de la transaction. */
export const lockDrive = (tx: Tx, orgId: string) => tx`SELECT pg_advisory_xact_lock(hashtext('zaleko.drive'), hashtext(${orgId}))`

export interface DriveRow {
  id: string, kind: 'folder' | 'file', parent_id: string | null, name: string, owner_id: string, mime: string | null, size: string
  version_id: string | null, trashed_at: Date | null, trashed_by: string | null, rank: number, in_trash: boolean
}

export const driveNotFound = (): never => attachmentError(404, 'NOT_FOUND', 'Cet élément n\'existe pas, est dans la corbeille ou ne vous est pas partagé.')

/** Élément et droit de la personne dessus, ou null s'il n'existe pas. */
export async function driveRow(tx: Tx, id: string, userId: string): Promise<DriveRow | null> {
  const [r] = await tx`SELECT id, kind, parent_id, name, owner_id, mime, size, version_id, trashed_at, trashed_by,
                              drive_role(id, ${userId}) AS rank, drive_trashed(id) AS in_trash FROM drive_items WHERE id = ${id}`
  return (r as unknown as DriveRow | undefined) ?? null
}

/** Élément actif sur lequel la personne a au moins ce droit. 404 s'il lui est invisible (on n'en révèle pas l'existence), 403 si son droit est insuffisant. */
export async function requireItem(tx: Tx, id: string, userId: string, min = VIEWER): Promise<DriveRow> {
  const r = await driveRow(tx, id, userId)
  if (!r || r.rank < VIEWER || r.in_trash) return driveNotFound()
  if (r.rank < min) attachmentError(403, 'FORBIDDEN', min === OWNER ? 'Seul le propriétaire peut faire cela.' : 'Vous pouvez consulter cet élément, pas le modifier.')
  return r
}

/** Dossier où la personne peut ajouter des éléments (null = la racine de ses propres fichiers). */
export async function requireTargetFolder(tx: Tx, parentId: string | null, userId: string): Promise<DriveRow | null> {
  if (!parentId) return null
  const f = await requireItem(tx, parentId, userId, EDITOR)
  if (f.kind !== 'folder') attachmentError(400, 'NOT_A_FOLDER', 'La destination n\'est pas un dossier.')
  return f
}

/** Noms occupés dans un dossier, ou à la racine d'une personne. */
export async function takenNames(tx: Tx, parentId: string | null, ownerId: string, exceptId: string | null = null): Promise<string[]> {
  const rows = await tx`SELECT name FROM drive_items WHERE coalesce(parent_id, owner_id) = ${parentId ?? ownerId} AND trashed_at IS NULL AND id IS DISTINCT FROM ${exceptId}`
  return rows.map(r => r.name as string)
}

export async function itemNamed(tx: Tx, parentId: string | null, ownerId: string, name: string) {
  const [r] = await tx`SELECT id, kind, name FROM drive_items WHERE coalesce(parent_id, owner_id) = ${parentId ?? ownerId} AND trashed_at IS NULL AND lower(name) = lower(${name})`
  return r as { id: string, kind: 'folder' | 'file', name: string } | undefined
}

/** Nom saisi, vérifié. */
export function checkedName(raw: string, kind: 'folder' | 'file'): string {
  const name = raw.normalize('NFC').replace(/\s+/g, ' ').trim()
  const issue = driveNameIssue(name)
  if (issue) attachmentError(400, 'BAD_NAME', issue)
  if (kind === 'file') assertAllowedType(name)
  return name
}

export function assertAllowedType(name: string) {
  const ext = splitName(name)[1].slice(1).toLowerCase()
  if (BLOCKED_EXT.has(ext)) attachmentError(415, 'BLOCKED_TYPE', `Les fichiers « .${ext} » ne peuvent pas être déposés (risque pour les destinataires).`)
}

export function nameTaken(existing: { id: string, kind: string, name: string }): never {
  const message = `Un ${existing.kind === 'folder' ? 'dossier' : 'fichier'} nommé « ${existing.name} » existe déjà à cet endroit.`
  throw createError({ statusCode: 409, message, data: { code: 'NAME_TAKEN', message, existing: { id: existing.id, kind: existing.kind } } })
}

/** Nombre de dossiers au-dessus d'un élément, lui compris. */
export async function depthOf(tx: Tx, id: string | null): Promise<number> {
  if (!id) return 0
  const [r] = await tx`WITH RECURSIVE up AS (SELECT parent_id, 1 AS d FROM drive_items WHERE id = ${id}
                       UNION ALL SELECT p.parent_id, up.d + 1 FROM drive_items p JOIN up ON p.id = up.parent_id WHERE up.d < 64) SELECT max(d) AS d FROM up`
  return Number(r?.d ?? 0)
}

/** Hauteur du sous-arbre et présence éventuelle d'un élément dans celui-ci. */
export async function subtree(tx: Tx, id: string, contains: string | null) {
  const [r] = await tx`WITH RECURSIVE down AS (SELECT id, 1 AS d FROM drive_items WHERE id = ${id}
                       UNION ALL SELECT c.id, down.d + 1 FROM drive_items c JOIN down ON c.parent_id = down.id WHERE down.d < 64)
                       SELECT max(d) AS height, coalesce(bool_or(id = ${contains}), false) AS contains FROM down`
  return { height: Number(r!.height), contains: r!.contains as boolean }
}

export function assertDepth(depth: number) {
  if (depth > DRIVE_MAX_DEPTH) attachmentError(400, 'TOO_DEEP', `Trop de dossiers imbriqués (${DRIVE_MAX_DEPTH} niveaux au plus).`)
}

export async function rootOf(tx: Tx, id: string): Promise<string> {
  const [r] = await tx`WITH RECURSIVE up AS (SELECT id, parent_id, 1 AS d FROM drive_items WHERE id = ${id}
                       UNION ALL SELECT p.id, p.parent_id, up.d + 1 FROM drive_items p JOIN up ON p.id = up.parent_id WHERE up.d < 64) SELECT id FROM up WHERE parent_id IS NULL`
  return r!.id as string
}

/** Peut-on retirer cet élément de son emplacement (corbeille, déplacement) ? Son propriétaire, ou un éditeur du dossier qui le contient. */
export async function canRemove(tx: Tx, item: DriveRow, userId: string) {
  if (item.rank >= OWNER) return true
  if (!item.parent_id) return false
  const [p] = await tx`SELECT drive_role(${item.parent_id}, ${userId}) AS rank`
  return Number(p!.rank) >= EDITOR
}

/** Espace occupé, envois en cours compris (ils réservent leur place). */
export async function driveUsage(tx: Tx, orgId: string, userId: string) {
  const [u] = await tx`SELECT coalesce(sum(size), 0)::bigint AS total, coalesce(sum(size) FILTER (WHERE created_by = ${userId}), 0)::bigint AS mine FROM drive_versions`
  const [s] = await tx`SELECT member_quota_bytes FROM drive_settings WHERE org_id = ${orgId}`
  return { used: Number(u!.total), limit: orgQuotaBytes(), mine: Number(u!.mine), memberLimit: s?.member_quota_bytes ? Number(s.member_quota_bytes) : null }
}

/** Ménage au fil de l'eau : envois abandonnés depuis un jour, corbeille de plus de 30 jours. */
export async function sweepDrive(tx: Tx) {
  await tx`DELETE FROM drive_versions WHERE status = 'uploading' AND created_at < now() - interval '1 day'`
  await tx`DELETE FROM drive_items WHERE trashed_at < now() - make_interval(days => ${DRIVE_TRASH_DAYS})`
}

const OFFICE: Record<string, string> = {
  ...OFFICE_MIME,
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
}
const LEGACY: Record<string, string> = { doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint' }

/** Type d'un fichier déposé, d'après ses premiers octets (jamais d'après ce qu'annonce le navigateur). */
export function driveMime(head: Buffer, name: string): string {
  const { mime } = classifyUpload(head, '', name)
  if (mime !== 'application/octet-stream') return mime
  const ext = splitName(name)[1].slice(1).toLowerCase()
  const sig = head.subarray(0, 12).toString('latin1')
  if (sig.startsWith('PK\x03\x04')) return OFFICE[ext] ?? 'application/zip'
  if (sig.startsWith('\xD0\xCF\x11\xE0')) return LEGACY[ext] ?? mime
  if (sig.slice(4, 8) === 'ftyp') return ext === 'm4a' ? 'audio/mp4' : ext === 'mp4' || ext === 'm4v' ? 'video/mp4' : mime
  if (sig.startsWith('\x1A\x45\xDF\xA3') && ext === 'webm') return 'video/webm'
  if (sig.startsWith('OggS')) return 'audio/ogg'
  if (sig.startsWith('RIFF') && sig.slice(8, 12) === 'WAVE') return 'audio/wav'
  if (ext === 'mp3' && (sig.startsWith('ID3') || head[0] === 0xff)) return 'audio/mpeg'
  return mime
}

/** Crée un fichier dont le contenu est déjà en mémoire (document vierge, conversion). L'appelant détient le verrou et a vérifié la destination. */
export async function createFile(tx: Tx, f: { orgId: string, parentId: string | null, userId: string, name: string, data: Buffer }): Promise<string> {
  const mime = driveMime(f.data.subarray(0, 8192), f.name)
  const name = freeName(f.name, await takenNames(tx, f.parentId, f.userId))
  const id = randomUUID()
  // La ligne de l'élément exige une version : on pose un identifiant provisoire, remplacé dans la même transaction.
  await tx`INSERT INTO drive_items (org_id, id, kind, parent_id, name, owner_id, mime, size, version_id, updated_by)
           VALUES (${f.orgId}, ${id}, 'file', ${f.parentId}, ${name}, ${f.userId}, ${mime}, ${f.data.length}, ${id}, ${f.userId})`
  const version = await storeVersion(tx, { orgId: f.orgId, itemId: id, n: 1, mime, by: f.userId, data: f.data })
  await tx`UPDATE drive_items SET version_id = ${version} WHERE id = ${id}`
  return id
}

/** Refuse un ajout qui dépasserait le quota de l'organisation ou de la personne. */
export async function assertRoom(tx: Tx, orgId: string, userId: string, bytes: number) {
  const u = await driveUsage(tx, orgId, userId)
  if (u.used + bytes > u.limit) attachmentError(507, 'ORG_QUOTA', `L'espace de l'organisation est plein (${driveSize(u.limit)}). Videz la corbeille ou supprimez des fichiers.`)
  if (u.memberLimit && u.mine + bytes > u.memberLimit) attachmentError(507, 'MEMBER_QUOTA', `Vous avez atteint votre limite de stockage (${driveSize(u.memberLimit)}).`)
}

/** Ne garde que les dernières versions d'un fichier. */
export const pruneVersions = (tx: Tx, itemId: string) =>
  tx`DELETE FROM drive_versions WHERE item_id = ${itemId} AND n <= (SELECT max(n) FROM drive_versions WHERE item_id = ${itemId}) - ${DRIVE_KEEP_VERSIONS}`

/** Éléments prêts à afficher, avec le droit de la personne. `where` filtre la table drive_items (alias i). */
export async function listItems(tx: Tx, userId: string, where: ReturnType<Tx>, order?: ReturnType<Tx>, limit = 1000) {
  const rows = await tx`
    SELECT i.*, drive_role(i.id, ${userId}) AS rank, o.display_name AS owner_name, a.updated_at AS owner_avatar, u.display_name AS updater_name,
           EXISTS (SELECT 1 FROM drive_shares s WHERE s.item_id = i.id) AS shared,
           (SELECT count(*)::int FROM drive_items c WHERE c.parent_id = i.id AND c.trashed_at IS NULL) AS children,
           (SELECT array_agg(e.display_name ORDER BY e.display_name) FROM drive_edit_sessions es JOIN users e ON e.id = ANY (es.users)
             WHERE es.item_id = i.id AND es.updated_at > now() - make_interval(hours => ${SESSION_FRESH_HOURS})) AS editors
      FROM drive_items i
      JOIN users o ON o.id = i.owner_id
      LEFT JOIN users u ON u.id = i.updated_by
      LEFT JOIN user_avatars a ON a.user_id = i.owner_id
     WHERE ${where}
     ORDER BY ${order ?? tx`i.kind = 'file', lower(i.name)`}
     LIMIT ${limit}`
  return rows.map(toDriveItem)
}

export function toDriveItem(r: Record<string, any>) {
  return {
    id: r.id as string,
    kind: r.kind as 'folder' | 'file',
    name: r.name as string,
    mime: r.mime as string | null,
    size: Number(r.size),
    parentId: r.parent_id as string | null,
    role: roleOfRank(Number(r.rank)),
    owner: { id: r.owner_id as string, name: r.owner_name as string, avatarUrl: avatarUrl(r.owner_id, r.owner_avatar) },
    shared: r.shared as boolean,
    children: r.children as number,
    /** Personnes qui modifient ce document en ce moment. */
    editors: (r.editors ?? []) as string[],
    versionId: r.version_id as string | null,
    updatedAt: r.updated_at as Date,
    updatedBy: (r.updater_name ?? null) as string | null,
    trashedAt: r.trashed_at as Date | null,
  }
}

/** Fil d'Ariane : dossiers parents que la personne peut ouvrir, du plus haut au plus proche. */
export async function drivePath(tx: Tx, id: string, userId: string) {
  const rows = await tx`WITH RECURSIVE up AS (SELECT id, parent_id, name, owner_id, 1 AS d FROM drive_items WHERE id = ${id}
                        UNION ALL SELECT p.id, p.parent_id, p.name, p.owner_id, up.d + 1 FROM drive_items p JOIN up ON p.id = up.parent_id WHERE up.d < 64)
                        SELECT id, name, owner_id, parent_id FROM up WHERE drive_role(id, ${userId}) > 0 ORDER BY d DESC`
  return { path: rows.map(r => ({ id: r.id as string, name: r.name as string })), mine: rows[0]?.owner_id === userId && !rows[0]?.parent_id }
}

export async function driveItem(tx: Tx, id: string, userId: string) {
  const [r] = await listItems(tx, userId, tx`i.id = ${id}`)
  return r!
}


/** Accès donnés sur un élément : les siens, puis ceux hérités de ses dossiers parents. */
export async function driveShares(tx: Tx, id: string) {
  const rows = await tx`
    WITH RECURSIVE up AS (SELECT id, parent_id, name, 1 AS d FROM drive_items WHERE id = ${id}
      UNION ALL SELECT p.id, p.parent_id, p.name, up.d + 1 FROM drive_items p JOIN up ON p.id = up.parent_id WHERE up.d < 64)
    SELECT s.user_id, s.group_id, s.everyone, s.role, up.d, up.name AS from_name, u.display_name, u.email, a.updated_at AS avatar_at, g.name AS group_name
      FROM up JOIN drive_shares s ON s.item_id = up.id
      LEFT JOIN users u ON u.id = s.user_id LEFT JOIN user_avatars a ON a.user_id = s.user_id
      LEFT JOIN calendar_groups g ON g.id = s.group_id
     ORDER BY up.d, s.everyone DESC, g.name NULLS LAST, u.display_name`
  return rows.map(r => ({
    type: (r.everyone ? 'everyone' : r.user_id ? 'user' : 'group') as 'everyone' | 'user' | 'group',
    id: (r.user_id ?? r.group_id ?? null) as string | null,
    name: (r.everyone ? 'Toute l\'organisation' : r.display_name ?? r.group_name) as string,
    email: (r.email ?? null) as string | null,
    avatarUrl: r.user_id ? avatarUrl(r.user_id, r.avatar_at) : null,
    role: r.role as 'viewer' | 'commenter' | 'editor',
    inheritedFrom: r.d > 1 ? r.from_name as string : null,
  }))
}
