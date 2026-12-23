// Retour du serveur de documents : qui est connecté, et le document à enregistrer.
// Double contrôle : le jeton de l'adresse (quel document, quelle session) et le JWT signé par le serveur de documents (le contenu du message).
// Seules les données SIGNÉES sont lues, jamais le corps brut.
const UUID = /^[0-9a-f-]{36}$/i

export default defineEventHandler(async (event) => {
  const o = requireOffice()
  const c = readUrlToken(getQuery(event).t, 'callback', o.secret)
  const body = await readBody(event).catch(() => null) as { token?: string } | null
  const bearer = /^Bearer (.+)$/.exec(getHeader(event, 'authorization') ?? '')?.[1]
  const signed = verifyJwt(bearer ?? body?.token ?? '', o.secret)
  const p = (signed?.payload ?? signed) as { key?: string, status?: number, users?: string[], url?: string, actions?: { userid: string }[] } | null
  if (!c || !p || p.key !== c.key || typeof p.status !== 'number') throw createError({ statusCode: 403, message: 'Jeton invalide' })

  const users = (Array.isArray(p.users) ? p.users : []).filter(u => UUID.test(u))
  const finished = p.status === 2 || p.status === 3
  if (finished || p.status === 6 || p.status === 7) {
    // 2 : tout le monde a fermé ; 6 : bouton Enregistrer ; 3 et 7 : le serveur signale une erreur mais fournit ce qu'il a.
    if (p.status === 3 || p.status === 7) console.error('office: enregistrement signalé en erreur', c.item)
    if (!p.url) throw createError({ statusCode: 502, message: 'Document manquant' })
    // Un échec renvoie une erreur 5xx : le serveur de documents réessaie, puis garde le document de son côté.
    const data = await fetchFromOffice(o, p.url)
    await withOrg(c.org, async (tx) => {
      await lockDrive(tx, c.org)
      await saveEdited(tx, { orgId: c.org, itemId: c.item, key: c.key, userId: users[0] ?? null, data })
      if (finished) await tx`DELETE FROM drive_edit_sessions WHERE item_id = ${c.item} AND key = ${c.key}`
    })
  } else if (p.status === 4) {
    await withOrg(c.org, tx => tx`DELETE FROM drive_edit_sessions WHERE item_id = ${c.item} AND key = ${c.key}`)
  } else if (p.status === 1) {
    await withOrg(c.org, tx => tx`UPDATE drive_edit_sessions SET users = ${users}::uuid[], updated_at = now() WHERE item_id = ${c.item} AND key = ${c.key}`)
  }
  return { error: 0 }
})
