import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import type { Tx } from './db'

// Lien avec le serveur de documents (ONLYOFFICE Docs), par son API native.
// Pourquoi pas WOPI : il renvoie le document entier dans le corps d'une requête, que Vercel refuse au-delà de 4,5 Mo. Ici, le serveur de
// documents nous donne une adresse, et c'est ZALEKO qui va chercher le fichier.
// Trois jetons, trois usages :
//  - la configuration de l'éditeur et les échanges entre serveurs : JWT HS256 signé avec le secret partagé (format imposé par ONLYOFFICE) ;
//  - les adresses que ZALEKO donne au serveur de documents (contenu, retour) : jeton signé avec une clé DÉRIVÉE, inutilisable comme JWT.

/** Taille maximale acceptée d'un document renvoyé par l'éditeur (au-delà de la limite d'envoi : on ne perd pas un travail en cours). */
const MAX_SAVED_BYTES = 100 * 1024 * 1024
/** Au-delà, une session dont on n'a plus de nouvelles n'est plus présentée comme active. */
export const SESSION_FRESH_HOURS = 12

const trimUrl = (u: string) => u.replace(/\/+$/, '')

export function officeConfig() {
  const c = useRuntimeConfig()
  const url = trimUrl(String(c.public.officeUrl || ''))
  const secret = String(c.officeJwtSecret || '')
  if (!url || !secret) return null
  return { url, secret, internal: trimUrl(String(c.officeInternalUrl || '')) || url, zaleko: trimUrl(String(c.officeCallbackUrl || '') || String(c.public.appUrl || '')) }
}
export function requireOffice() {
  return officeConfig() ?? attachmentError(503, 'OFFICE_OFF', 'La modification en ligne n\'est pas activée sur ce serveur.')
}

// ---------------------------------------------------------------- jetons
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
const mac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest()
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b)

export function signJwt(payload: object, secret: string, seconds = 3600): string {
  const now = Math.floor(Date.now() / 1000)
  const data = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ ...payload, iat: now, exp: now + seconds })}`
  return `${data}.${mac(secret, data).toString('base64url')}`
}
export function verifyJwt(token: string, secret: string): Record<string, any> | null {
  const [h, p, s, extra] = token.split('.')
  if (!h || !p || !s || extra !== undefined) return null
  try {
    if (JSON.parse(Buffer.from(h, 'base64url').toString()).alg !== 'HS256') return null
    if (!same(mac(secret, `${h}.${p}`), Buffer.from(s, 'base64url'))) return null
    const v = JSON.parse(Buffer.from(p, 'base64url').toString())
    return v.exp && v.exp * 1000 < Date.now() - 60_000 ? null : v
  } catch { return null }
}

type UrlClaims = { use: 'content', org: string, item: string, version: string, exp: number } | { use: 'callback', org: string, item: string, key: string }
const urlKey = (secret: string) => mac(secret, 'zaleko:office:url:v1')
export function signUrlToken(claims: UrlClaims, secret: string): string {
  const p = b64(claims)
  return `${p}.${mac(urlKey(secret), p).toString('base64url')}`
}
export function readUrlToken<U extends UrlClaims['use']>(token: unknown, use: U, secret: string): Extract<UrlClaims, { use: U }> | null {
  if (typeof token !== 'string') return null
  const [p, s] = token.split('.')
  if (!p || !s || !same(mac(urlKey(secret), p), Buffer.from(s, 'base64url'))) return null
  try {
    const c = JSON.parse(Buffer.from(p, 'base64url').toString()) as UrlClaims
    return c.use !== use || ('exp' in c && c.exp < Date.now()) ? null : c as Extract<UrlClaims, { use: U }>
  } catch { return null }
}

type Office = NonNullable<ReturnType<typeof officeConfig>>
export const contentUrl = (o: Office, org: string, item: string, version: string) =>
  `${o.zaleko}/api/office/content?t=${signUrlToken({ use: 'content', org, item, version, exp: Date.now() + 3_600_000 }, o.secret)}`
export const callbackUrl = (o: Office, org: string, item: string, key: string) =>
  `${o.zaleko}/api/office/callback?t=${signUrlToken({ use: 'callback', org, item, key }, o.secret)}`

// ---------------------------------------------------------------- appels au serveur de documents
async function officePost(o: Office, path: string, body: Record<string, unknown>, timeout: number): Promise<any> {
  const r = await fetch(`${o.internal}${path}`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeout),
    headers: { 'content-type': 'application/json', 'accept': 'application/json' },
    body: JSON.stringify({ ...body, token: signJwt(body, o.secret, 300) }),
  })
  if (!r.ok) throw new Error(`office ${path} : HTTP ${r.status}`)
  return r.json()
}

/** Télécharge un document produit par le serveur de documents. Seul le CHEMIN de l'adresse reçue est utilisé : la requête part toujours vers
 *  le serveur configuré, jamais vers un hôte choisi par l'appelant. */
export async function fetchFromOffice(o: Office, url: string): Promise<Buffer> {
  const from = new URL(url)
  const to = new URL(o.internal)
  to.pathname = from.pathname
  to.search = from.search
  const r = await fetch(to, { redirect: 'error', signal: AbortSignal.timeout(120_000) })
  if (!r.ok || !r.body) throw new Error(`office : document illisible (HTTP ${r.status})`)
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of r.body as unknown as AsyncIterable<Uint8Array>) {
    size += part.length
    if (size > MAX_SAVED_BYTES) throw new Error('office : document trop gros')
    parts.push(part)
  }
  if (!size) throw new Error('office : document vide')
  return Buffer.concat(parts)
}

const CONVERT_ERRORS: Record<string, string> = { '-3': 'Ce fichier est illisible ou endommagé.', '-5': 'Ce fichier est protégé par un mot de passe : retirez-le, puis réessayez.' }
export async function convertDocument(o: Office, p: { url: string, title: string, from: string, to: string }): Promise<Buffer> {
  const r = await officePost(o, '/converter', { async: false, filetype: p.from, outputtype: p.to, key: randomUUID(), title: p.title, url: p.url, region: 'fr-FR' }, 100_000)
  if (r.error || !r.endConvert || !r.fileUrl) {
    console.error('office: conversion', r.error ?? r)
    attachmentError(422, 'CONVERT_FAILED', CONVERT_ERRORS[String(r.error)] ?? 'Ce fichier n\'a pas pu être converti.')
  }
  return fetchFromOffice(o, r.fileUrl)
}

/** Ordre au serveur de documents pour une session ouverte. Sans effet sur la suite s'il échoue : les droits sont de toute façon revérifiés à l'ouverture. */
export async function command(o: Office, c: 'drop' | 'meta' | 'forcesave', key: string, extra: object) {
  try {
    const r = await officePost(o, '/command', { c, key, ...extra }, 5000)
    if (r.error && r.error !== 1 && r.error !== 4) console.error(`office: commande ${c}`, r.error) // 1 : session inconnue, 4 : rien à faire
  } catch (e) { console.error(`office: commande ${c}`, (e as Error).message) }
}

// ---------------------------------------------------------------- sessions de modification
/** Clé de la session en cours sur un document, créée au besoin. */
export async function openSession(tx: Tx, orgId: string, itemId: string): Promise<string> {
  const [r] = await tx`INSERT INTO drive_edit_sessions (org_id, item_id, key) VALUES (${orgId}, ${itemId}, ${randomUUID()})
                       ON CONFLICT (item_id) DO UPDATE SET updated_at = now() RETURNING key`
  return r!.key as string
}

/** Personnes qui modifient ce document en ce moment. */
export async function currentEditors(tx: Tx, itemId: string): Promise<string[]> {
  const rows = await tx`SELECT u.display_name FROM drive_edit_sessions s JOIN users u ON u.id = ANY (s.users)
                         WHERE s.item_id = ${itemId} AND s.updated_at > now() - make_interval(hours => ${SESSION_FRESH_HOURS}) ORDER BY u.display_name`
  return rows.map(r => r.display_name as string)
}

/** Après un changement d'accès ou une mise à la corbeille : coupe la modification aux personnes qui n'en ont plus le droit, dans tout le sous-arbre. */
export async function dropLostEditors(orgId: string, itemId: string) {
  const o = officeConfig()
  if (!o) return
  const rows = await withOrg(orgId, tx => tx`
    WITH RECURSIVE down AS (SELECT id, 1 AS d FROM drive_items WHERE id = ${itemId}
      UNION ALL SELECT c.id, down.d + 1 FROM drive_items c JOIN down ON c.parent_id = down.id WHERE down.d < 64)
    SELECT s.key, array_agg(u.id) AS users FROM drive_edit_sessions s JOIN down ON down.id = s.item_id CROSS JOIN LATERAL unnest(s.users) AS u(id)
     WHERE drive_trashed(s.item_id) OR drive_role(s.item_id, u.id) < ${EDITOR} GROUP BY s.key`)
  await Promise.all(rows.map(r => command(o, 'drop', r.key, { users: r.users })))
}

export async function renameInEditors(orgId: string, itemId: string, title: string) {
  const o = officeConfig()
  if (!o) return
  const [s] = await withOrg(orgId, tx => tx`SELECT key FROM drive_edit_sessions WHERE item_id = ${itemId} AND users <> '{}'`)
  if (s) await command(o, 'meta', s.key, { meta: { title } })
}

/** Enregistre le document renvoyé par l'éditeur. Une session = une version, quel que soit le nombre d'enregistrements ; rejouer un retour ne crée pas de doublon.
 *  Ni le quota ni la corbeille n'empêchent d'enregistrer : on ne perd jamais un travail déjà fait. */
export async function saveEdited(tx: Tx, p: { orgId: string, itemId: string, key: string, userId: string | null, data: Buffer }) {
  const [it] = await tx`SELECT id, name, owner_id FROM drive_items WHERE id = ${p.itemId} AND kind = 'file'`
  if (!it) return false // supprimé définitivement entre-temps
  const [who] = p.userId ? await tx`SELECT user_id FROM memberships WHERE org_id = ${p.orgId} AND user_id = ${p.userId}` : []
  const by = (who?.user_id ?? it.owner_id) as string
  const [prev] = await tx`SELECT id, n FROM drive_versions WHERE item_id = ${p.itemId} AND edit_key = ${p.key}`
  const [top] = await tx`SELECT coalesce(max(n), 0) AS n FROM drive_versions WHERE item_id = ${p.itemId}`
  const last = Number(top!.n)
  const n = prev ? Number(prev.n) : last + 1
  const mime = driveMime(p.data.subarray(0, 8192), it.name)
  if (prev) await tx`DELETE FROM drive_versions WHERE id = ${prev.id}`
  const id = await storeVersion(tx, { orgId: p.orgId, itemId: p.itemId, n, mime, by, data: p.data, editKey: p.key })
  // Une version plus récente existe déjà (autre envoi) : on garde celle-ci dans l'historique sans écraser la suivante.
  if (n >= last) await tx`UPDATE drive_items SET version_id = ${id}, mime = ${mime}, size = ${p.data.length}, updated_at = now(), updated_by = ${by} WHERE id = ${p.itemId}`
  await pruneVersions(tx, p.itemId)
  return true
}
