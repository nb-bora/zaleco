import { createHash, randomBytes } from 'node:crypto'

/** Jeton secret d'un agenda d'abonnement : 32 octets aléatoires, en base64url (43 caractères). */
export const newFeedToken = () => randomBytes(32).toString('base64url')
export const FEED_TOKEN = /^[A-Za-z0-9_-]{43}$/
/** Condensat stocké en base : le jeton lui-même n'est jamais conservé. */
export const feedHash = (token: string) => createHash('sha256').update(token).digest()
