import postgres from 'postgres'

// Une connexion réutilisée par instance (fonction Vercel « chaude » ou serveur de dev).
// prepare:false : compatible PgBouncer en mode transaction (URL « pooled » de Neon).
let _sql: postgres.Sql | undefined

export function useDb(): postgres.Sql {
  if (!_sql) {
    const url = useRuntimeConfig().databaseUrl
    if (!url) throw createError({ statusCode: 503, message: 'Base de données non configurée' })
    _sql = postgres(url, {
      prepare: false,
      max: process.env.VERCEL ? 1 : 10,
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
    })
  }
  return _sql
}

export type Tx = postgres.TransactionSql

/**
 * Exécute fn dans une transaction où le contexte d'organisation est posé
 * avec set_config(..., true) : il disparaît au COMMIT/ROLLBACK (pas de fuite
 * vers la requête suivante, même derrière PgBouncer — prototype 1).
 * orgId doit TOUJOURS provenir d'une appartenance vérifiée (requireMember),
 * jamais directement de l'entrée utilisateur : la RLS ne sait pas qui pose le contexte.
 */
export async function withOrg<T>(orgId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const result = await useDb().begin(async (tx) => {
    await tx`SELECT set_config('app.org_id', ${orgId}, true)`
    return fn(tx)
  })
  return result as T
}

export async function audit(
  db: postgres.Sql | Tx,
  entry: { orgId?: string | null, actorId?: string | null, action: string, target?: string | null, meta?: Record<string, unknown> },
) {
  await db`INSERT INTO audit_log (org_id, actor_id, action, target, meta)
           VALUES (${entry.orgId ?? null}, ${entry.actorId ?? null}, ${entry.action}, ${entry.target ?? null}, ${db.json((entry.meta ?? {}) as postgres.JSONValue)})`
}
