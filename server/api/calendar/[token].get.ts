import type { IcsEvent } from '../../utils/ics'

// Agenda d'abonnement (lien ICS) : toutes les réunions planifiées de l'utilisateur, dans toutes ses organisations
// (organisateur ou invité, annulées exclues), de la veille à un an. Accès par jeton secret, sans session :
// les agendas s'abonnent par URL. 404 si le jeton est inconnu ou révoqué.
export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token') ?? ''
  const notFound = () => createError({ statusCode: 404, message: 'Agenda introuvable.' })
  if (!FEED_TOKEN.test(token)) throw notFound()

  const [feed] = await useDb()`SELECT user_id FROM calendar_feeds WHERE token_hash = ${feedHash(token)}`
  if (!feed) throw notFound()
  const userId = feed.user_id as string

  const memberships = await useDb()`SELECT org_id FROM memberships WHERE user_id = ${userId}`
  const events: IcsEvent[] = []
  for (const m of memberships) {
    const orgId = m.org_id as string
    const rows = await withOrg(orgId, async (tx) => {
      // « Après ma réponse » : une invitation n'entre dans l'agenda qu'une fois acceptée (oui ou peut-être).
      const afterResponse = (await userPrefs(tx, userId)).autoAdd === 'after_response'
      return tx`
      SELECT c.id, c.code, c.title, c.description, c.scheduled_at, c.duration_min, u.display_name AS organizer_name, u.email AS organizer_email
        FROM calls c JOIN users u ON u.id = c.created_by
       WHERE c.scheduled_at IS NOT NULL AND c.cancelled_at IS NULL
         AND c.scheduled_at >= now() - interval '1 day' AND c.scheduled_at < now() + interval '366 days'
         AND (c.created_by = ${userId}
              OR EXISTS (SELECT 1 FROM call_invitees i WHERE i.call_id = c.id AND i.user_id = ${userId} AND (${!afterResponse}::boolean OR i.rsvp IN ('yes', 'maybe')))
              OR (c.conversation_id IS NOT NULL AND EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id = c.conversation_id AND cm.user_id = ${userId})))
       ORDER BY c.scheduled_at`
    })
    for (const c of rows) {
      const start = new Date(c.scheduled_at as string)
      events.push({
        uid: c.id as string,
        start,
        end: new Date(start.getTime() + Number(c.duration_min ?? DEFAULT_DURATION_MIN) * 60_000),
        title: (c.title as string | null) ?? 'Réunion ZALEKO',
        description: c.description as string | null,
        url: meetingUrl(event, orgId, c.code as string),
        organizer: { name: c.organizer_name as string, email: c.organizer_email as string },
        attendees: [],
      })
    }
  }

  // Le lien donne accès aux réunions : pas de cache partagé, pas de fuite du jeton par l'en-tête Referer.
  setResponseHeaders(event, {
    'Content-Type': 'text/calendar; charset=utf-8',
    'Content-Disposition': 'inline; filename="zaleko.ics"',
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex',
  })
  return buildFeedIcs(events, 'ZALEKO – mes réunions')
})
