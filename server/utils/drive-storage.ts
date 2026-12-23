import type { Tx } from './db'
import { DRIVE_CHUNK_BYTES, chunkCount } from '../../shared/utils/drive'

// Stockage du contenu des fichiers. TOUT accès aux octets passe par ces fonctions : pour passer un jour à un stockage objet
// (S3 ou compatible), il suffit de les réécrire. Aujourd'hui : morceaux de taille fixe dans PostgreSQL (aucun coût supplémentaire).

/** Enregistre un morceau. Idempotent : false si ce morceau était déjà reçu (nouvel essai après une coupure). */
export async function putChunk(tx: Tx, orgId: string, versionId: string, n: number, data: Buffer): Promise<boolean> {
  const r = await tx`INSERT INTO drive_chunks (org_id, version_id, n, data) VALUES (${orgId}, ${versionId}, ${n}, ${data}) ON CONFLICT DO NOTHING RETURNING n`
  return r.length > 0
}

export async function missingChunks(tx: Tx, versionId: string, size: number): Promise<number[]> {
  const have = new Set((await tx`SELECT n FROM drive_chunks WHERE version_id = ${versionId}`).map(r => r.n as number))
  return Array.from({ length: chunkCount(size) }, (_, n) => n).filter(n => !have.has(n))
}

/** Premiers octets, pour reconnaître le type réel du fichier. */
export async function readHead(tx: Tx, versionId: string, bytes = 8192): Promise<Buffer> {
  const [r] = await tx`SELECT substring(data FROM 1 FOR ${bytes}::int) AS head FROM drive_chunks WHERE version_id = ${versionId} AND n = 0`
  return (r?.head as Buffer | undefined) ?? Buffer.alloc(0)
}

/** Lit [start, end] morceau par morceau : jamais le fichier entier en mémoire, ni une longue transaction ouverte. */
export async function* readRange(orgId: string, versionId: string, start: number, end: number): AsyncGenerator<Buffer> {
  for (let n = Math.floor(start / DRIVE_CHUNK_BYTES); n * DRIVE_CHUNK_BYTES <= end; n++) {
    const base = n * DRIVE_CHUNK_BYTES
    const from = Math.max(start, base) - base
    const to = Math.min(end, base + DRIVE_CHUNK_BYTES - 1) - base
    const [r] = await withOrg(orgId, tx => tx`SELECT substring(data FROM ${from + 1}::int FOR ${to - from + 1}::int) AS part FROM drive_chunks WHERE version_id = ${versionId} AND n = ${n}`)
    if (!r) throw new Error('drive: morceau manquant')
    yield r.part as Buffer
  }
}
