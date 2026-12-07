import { z } from 'zod'

const Body = z.object({
  displayName: z.string().transform(s => s.normalize('NFKC').replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(2, 'Indiquez votre nom (2 caractères minimum).').max(80, 'Nom trop long (80 caractères maximum).')),
  email: z.string().max(254).transform(normalizeEmail).pipe(z.string().email('Adresse e-mail invalide.')),
  password: z.string().max(PASSWORD_MAX, `${PASSWORD_MAX} caractères maximum.`),
  // Champ piège invisible pour les humains : rempli = robot.
  website: z.string().optional(),
})

function fieldError(statusCode: number, field: string, message: string): never {
  throw createError({ statusCode, message, data: { field, message } })
}

/**
 * Inscription.
 * Contrôles côté serveur (seule autorité) : piège à robots, limitation par IP,
 * politique de mot de passe (longueur, robustesse zxcvbn, données personnelles),
 * mot de passe absent des fuites connues (HIBP, k-anonymat).
 */
export default defineEventHandler(async (event) => {
  const body = await parseBody(event, Body)
  const ip = clientIp(event)

  if (body.website) fieldError(400, 'form', 'Inscription refusée.')
  await assertRegisterAllowed(event, ip)

  const report = await evaluatePassword(body.password, body.displayName, body.email)
  const problem = passwordProblem(report)
  if (problem) fieldError(400, 'password', problem)

  const leaks = await pwnedCount(body.password)
  if (leaks && leaks > 0)
    fieldError(400, 'password', `Ce mot de passe figure dans des fuites de données publiques (${leaks.toLocaleString('fr-FR')} fois). Choisissez-en un autre.`)

  const passwordHash = await hashPassword(body.password)
  const userId = await useDb().begin(async (tx) => {
    const [u] = await tx`
      INSERT INTO users (email, display_name, password_hash)
      VALUES (${body.email}, ${body.displayName}, ${passwordHash})
      ON CONFLICT (email) DO NOTHING
      RETURNING id`
    if (!u) return null
    // Chaque compte reçoit son propre espace de travail ; on y ajoute ensuite des membres.
    const [org] = await tx`
      INSERT INTO organizations (name, kind, created_by)
      VALUES (${`Espace de ${body.displayName}`.slice(0, 80)}, 'personal', ${u.id})
      RETURNING id`
    await tx`INSERT INTO memberships (org_id, user_id, role) VALUES (${org!.id}, ${u.id}, 'owner')`
    await audit(tx, { orgId: org!.id, actorId: u.id, action: 'user.register', meta: { ip } })
    return u.id as string
  })

  // Compté après les contrôles : corriger son mot de passe n'épuise pas la limite.
  await recordAttempt('register', body.email, ip, Boolean(userId))
  if (!userId) fieldError(409, 'email', 'Un compte existe déjà avec cette adresse. Connectez-vous plutôt.')

  await createSession(event, userId, true)
  await touchDevice(event, userId) // l'appareil d'inscription est connu : pas d'alerte à la prochaine connexion
  // Code de vérification envoyé immédiatement ; l'accès à l'application attend la confirmation.
  const sent = await issueVerificationCode({ id: userId, email: body.email, displayName: body.displayName })
  setResponseStatus(event, 201)
  return { ok: true, verificationSent: sent.sent }
})
