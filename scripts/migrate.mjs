// Applique les migrations SQL, crée le rôle applicatif, puis audite le schéma (règles du prototype RLS).
// Variables : NUXT_DATABASE_ADMIN_URL (propriétaire du schéma), ZALEKO_APP_ROLE_PASSWORD (optionnelle).
import { readdir, readFile } from 'node:fs/promises'
import postgres from 'postgres'

const url = process.env.NUXT_DATABASE_ADMIN_URL
if (!url) {
  console.error('NUXT_DATABASE_ADMIN_URL manquante (voir .env.example)')
  process.exit(1)
}
const sql = postgres(url, { max: 1, onnotice: () => {} })
const dir = new URL('../server/db/migrations/', import.meta.url)

try {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`
  const done = new Set((await sql`SELECT name FROM schema_migrations`).map(r => r.name))
  for (const f of (await readdir(dir)).filter(f => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue
    const body = await readFile(new URL(f, dir), 'utf8')
    await sql.begin(async (tx) => {
      await tx.unsafe(body)
      await tx`INSERT INTO schema_migrations (name) VALUES (${f})`
    })
    console.log(`migration appliquée : ${f}`)
  }

  // Rôle applicatif : ni superutilisateur, ni propriétaire, ni BYPASSRLS.
  const pwd = process.env.ZALEKO_APP_ROLE_PASSWORD
  if (pwd) {
    const exists = await sql`SELECT 1 FROM pg_roles WHERE rolname = 'zaleko_app'`
    if (!exists.length)
      await sql.unsafe(`CREATE ROLE zaleko_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '${pwd.replaceAll("'", "''")}'`)
    else {
      // Un propriétaire non superutilisateur (Neon, etc.) n'a pas le droit de citer SUPERUSER/BYPASSRLS, même pour les
      // laisser à NO : on ne les ré-impose que si le compte admin est superutilisateur. L'audit plus bas échoue de toute façon
      // si le rôle applicatif est privilégié.
      const [{ su }] = await sql`SELECT rolsuper AS su FROM pg_roles WHERE rolname = current_user`
      await sql.unsafe(`ALTER ROLE zaleko_app LOGIN ${su ? 'NOSUPERUSER NOBYPASSRLS ' : ''}PASSWORD '${pwd.replaceAll("'", "''")}'`)
    }
    await sql.unsafe(`
      GRANT USAGE ON SCHEMA public TO zaleko_app;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO zaleko_app;
      REVOKE UPDATE, DELETE ON audit_log FROM zaleko_app;
      REVOKE ALL ON schema_migrations FROM zaleko_app;
      GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO zaleko_app;
      GRANT EXECUTE ON FUNCTION app_current_org(), app_current_invite(), app_current_email() TO zaleko_app;`)
    console.log('rôle zaleko_app prêt')
  }

  // Audit automatique (cf. prototype 1, T19).
  const problems = await sql`
    SELECT 'table avec org_id sans RLS forcée : ' || c.relname AS p
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r'
       AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'org_id')
       AND c.relname NOT IN ('memberships', 'audit_log')
       AND NOT (c.relrowsecurity AND c.relforcerowsecurity)
    UNION ALL
    SELECT 'vue sans security_invoker : ' || c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'v' AND NOT coalesce('security_invoker=true' = ANY (c.reloptions), false)
    UNION ALL
    SELECT 'fonction SECURITY DEFINER : ' || p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prosecdef
    UNION ALL
    SELECT 'rôle applicatif privilégié' FROM pg_roles WHERE rolname = 'zaleko_app' AND (rolsuper OR rolbypassrls)`
  if (problems.length) {
    console.error('AUDIT DU SCHÉMA EN ÉCHEC :\n - ' + problems.map(r => r.p).join('\n - '))
    process.exitCode = 1
  } else {
    console.log('audit du schéma : conforme')
  }
} finally {
  await sql.end()
}
