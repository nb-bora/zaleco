import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import type { H3Event } from 'h3'
import type { ZodTypeAny, z } from 'zod'

// ---------------------------------------------------------------- mots de passe (scrypt, sans dépendance)
const N = 32768, R = 8, P = 1, KEYLEN = 64
const MAXMEM = 128 * N * R * 2

function scrypt(password: string, salt: Buffer, n = N, r = R, p = P): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize('NFKC'), salt, KEYLEN, { N: n, r, p, maxmem: MAXMEM }, (err, key) => (err ? reject(err) : resolve(key))))
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scrypt(password, salt)
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64url')}$${key.toString('base64url')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, n, r, p, salt, hash] = stored.split('$')
  if (algo !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64url')
  const key = await scrypt(password, Buffer.from(salt, 'base64url'), Number(n), Number(r), Number(p))
  return key.length === expected.length && timingSafeEqual(key, expected)
}

// Hachage factice : même coût de calcul quand l'e-mail n'existe pas (pas d'énumération par le temps).
let dummyHash: Promise<string> | undefined
export function getDummyHash() {
  return (dummyHash ??= hashPassword(randomBytes(16).toString('hex')))
}

// ---------------------------------------------------------------- jetons de session
export function newSessionToken() {
  return randomBytes(32).toString('base64url')
}

export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest()
}

// ---------------------------------------------------------------- validation
export async function parseBody<S extends ZodTypeAny>(event: H3Event, schema: S): Promise<z.infer<S>> {
  const body = await readBody(event).catch(() => undefined)
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw createError({ statusCode: 400, message: 'Requête invalide', data: { field: issue?.path.join('.'), message: issue?.message } })
  }
  return parsed.data
}

export function parseQuery<S extends ZodTypeAny>(event: H3Event, schema: S): z.infer<S> {
  const parsed = schema.safeParse(getQuery(event))
  if (!parsed.success) throw createError({ statusCode: 400, message: 'Paramètres invalides' })
  return parsed.data
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function uuidParam(event: H3Event, name: string): string {
  const v = getRouterParam(event, name)
  if (!v || !UUID.test(v)) throw createError({ statusCode: 404, message: 'Introuvable' })
  return v.toLowerCase()
}

/** Vrai si le hachage stocké utilise des paramètres plus faibles que les actuels (mise à niveau à la connexion). */
export function needsRehash(stored: string) {
  const [algo, n, r, p] = stored.split('$')
  return algo !== 'scrypt' || Number(n) < N || Number(r) < R || Number(p) < P
}
