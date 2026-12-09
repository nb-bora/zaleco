import { createPublicKey, verify } from 'node:crypto'

// Préfixe DER d'une clé publique Ed25519 (SubjectPublicKeyInfo) : on y ajoute les 32 octets bruts de la clé.
const ED25519_SPKI = Buffer.from('302a300506032b6570032100', 'hex')

/** Vérifie une signature Ed25519 d'Olm (clé et signature en base64 sans remplissage). */
export function verifyEd25519(publicKeyB64: string, message: string, signatureB64: string): boolean {
  try {
    const raw = Buffer.from(publicKeyB64, 'base64')
    if (raw.length !== 32) return false
    const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI, raw]), format: 'der', type: 'spki' })
    return verify(null, Buffer.from(message), key, Buffer.from(signatureB64, 'base64'))
  } catch {
    return false
  }
}

export const deviceSignedText = (identityKey: string) => `zaleko-device:${identityKey}`
export const keySignedText = (key: string) => `zaleko-otk:${key}`
