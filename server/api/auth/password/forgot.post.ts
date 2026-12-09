import { createHash } from 'node:crypto'
import { z } from 'zod'

const Body = z.object({ email: z.string().max(254).transform(normalizeEmail) })

const PER_IP_PER_HOUR = 10
const PER_ADDRESS_PER_HOUR = 3

/**
 * Mot de passe oublié. Réponse identique et immédiate que le compte existe ou non
 * (pas d'énumération) ; le travail et l'e-mail partent après la réponse.
 *  - compte existant : lien de réinitialisation ;
 *  - adresse inconnue : e-mail « aucun compte associé » envoyé à cette adresse seulement (aide la personne qui s'est
 *    trompée d'adresse, et ne révèle rien à un tiers puisque la réponse HTTP reste identique).
 * Limites, comptées pour TOUTES les demandes (compte existant ou non) : 10 / heure / IP et 3 / heure / adresse.
 */
export default defineEventHandler(async (event) => {
  const { email } = await parseBody(event, Body)
  const ip = clientIp(event)
  runAfterResponse(event, (async () => {
    const db = useDb()
    const emailHash = createHash('sha256').update(email).digest()
    const [{ id }] = await db`INSERT INTO forgot_requests (ip, email_hash) VALUES (${ip}, ${emailHash}) RETURNING id` as unknown as [{ id: number }]
    // Rang de CETTE demande : on ne compte que celles qui la précèdent (id <= le sien), sinon des demandes
    // simultanées se bloqueraient les unes les autres à cause de celles arrivées juste après.
    const [{ by_ip, by_addr }] = await db`
      SELECT count(*) FILTER (WHERE ip IS NOT DISTINCT FROM ${ip})::int AS by_ip,
             count(*) FILTER (WHERE email_hash = ${emailHash})::int AS by_addr
        FROM forgot_requests WHERE id <= ${id} AND created_at > now() - interval '1 hour'` as unknown as [{ by_ip: number, by_addr: number }]
    if (by_ip > PER_IP_PER_HOUR || by_addr > PER_ADDRESS_PER_HOUR) return

    const [u] = await db`SELECT id, display_name FROM users WHERE email = ${email}`
    if (!u) {
      await sendMail(email, mails.noAccount(email, `${appUrl(event)}/inscription?email=${encodeURIComponent(email)}`), { template: 'no_account' })
      return
    }
    const token = await createPasswordReset(u.id, ip)
    await audit(db, { actorId: u.id, action: 'password.reset_requested', meta: { ip } })
    await sendMail(email, mails.passwordReset(u.display_name, links(event).reset(token), ip ?? 'inconnue'), { userId: u.id, template: 'password_reset' })
  })())
  return { ok: true }
})
