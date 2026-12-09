import { z } from 'zod'

const Body = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/),
  displayName: z.string().transform(s => s.normalize('NFKC').replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(2, 'Indiquez votre nom (2 caractères minimum).').max(80, 'Nom trop long (80 caractères maximum).')),
  password: z.string().max(PASSWORD_MAX, `${PASSWORD_MAX} caractères maximum.`),
  website: z.string().optional(), // piège à robots
})

function fail(statusCode: number, field: string, message: string, code?: string): never {
  throw createError({ statusCode, message, data: { field, message, code } })
}

/**
 * Création de compte à partir d'une invitation. L'adresse n'est PAS saisie : c'est celle de l'invitation
 * (correspondance garantie). Recevoir le lien prouve la possession de la boîte : l'adresse est vérifiée.
 * Compte + espace personnel + adhésion + invitation « ACCEPTED » dans UNE transaction ; un jeton ne sert qu'une fois.
 */
export default defineEventHandler(async (event) => {
  const body = await parseBody(event, Body)
  const ip = clientIp(event)
  if (body.website) fail(400, 'form', 'Inscription refusée.')
  await assertInviteLookupAllowed(event, ip)
  await assertRegisterAllowed(event, ip)

  const tokenHash = hashToken(body.token)
  const inv = await withInvite({ tokenHash }, async (tx) => {
    await expireStale(tx)
    const [r] = await tx`SELECT id, email, status FROM org_invitations WHERE token_hash = ${tokenHash}`
    return r
  })
  if (!inv) { await recordInviteMiss(ip); fail(404, 'token', 'Ce lien d\'invitation n\'est pas valide.', 'INVALID_LINK') }
  if (inv.status !== 'PENDING') fail(410, 'token', 'Cette invitation n\'est plus valable (expirée, annulée ou déjà utilisée).', 'NOT_PENDING')

  const report = await evaluatePassword(body.password, body.displayName, inv.email)
  const problem = passwordProblem(report)
  if (problem) fail(400, 'password', problem)
  const leaks = await pwnedCount(body.password)
  if (leaks && leaks > 0) fail(400, 'password', `Ce mot de passe figure dans des fuites de données publiques (${leaks.toLocaleString('fr-FR')} fois). Choisissez-en un autre.`)
  const passwordHash = await hashPassword(body.password)

  const done = await withInvite({ tokenHash }, async (tx) => {
    // Verrou : deux envois simultanés du même lien ne créent qu'un compte.
    const [lock] = await tx`SELECT id, org_id, role, invited_by FROM org_invitations
                             WHERE token_hash = ${tokenHash} AND status = 'PENDING' AND expires_at > now() FOR UPDATE`
    if (!lock) return { error: 'NOT_PENDING' as const }
    const [u] = await tx`
      INSERT INTO users (email, display_name, password_hash, email_verified_at)
      VALUES (${inv.email}, ${body.displayName}, ${passwordHash}, now())
      ON CONFLICT (email) DO NOTHING RETURNING id`
    if (!u) return { error: 'ACCOUNT_EXISTS' as const }
    const [own] = await tx`INSERT INTO organizations (name, kind, created_by) VALUES (${`Espace de ${body.displayName}`.slice(0, 80)}, 'personal', ${u.id}) RETURNING id`
    await tx`INSERT INTO memberships (org_id, user_id, role) VALUES (${own!.id}, ${u.id}, 'owner')`
    const r = await answerInvitation(tx, lock.id, { id: u.id, email: inv.email }, true)
    if (!r) throw new Error('invitation non consommée') // annule toute la transaction
    await audit(tx, { orgId: own!.id, actorId: u.id, action: 'user.register', meta: { ip, via: 'invitation' } })
    return { userId: u.id as string, orgId: r.orgId, invitedBy: r.invitedBy }
  })
  if ('error' in done) {
    await recordAttempt('register', inv.email, ip, false)
    if (done.error === 'ACCOUNT_EXISTS') fail(409, 'email', 'Un compte existe déjà avec cette adresse. Connectez-vous pour répondre à l\'invitation.', 'ACCOUNT_EXISTS')
    fail(410, 'token', 'Cette invitation n\'est plus valable (expirée, annulée ou déjà utilisée).', 'NOT_PENDING')
  }

  await recordAttempt('register', inv.email, ip, true)
  await createSession(event, done.userId, true)
  await touchDevice(event, done.userId)
  runAfterResponse(event, sendMail(inv.email, mails.welcome(body.displayName, links(event).home), { userId: done.userId, template: 'welcome' }))
  notifyInviter(event, done, body.displayName, true)
  setResponseStatus(event, 201)
  return { ok: true, orgId: done.orgId, displayName: body.displayName, email: inv.email as string }
})
