import { z } from 'zod'

const email = z.string().trim().toLowerCase().max(254).regex(/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/, 'Adresse e-mail invalide.')
const Body = z.object({
  /** Libérer les salles quand tous les invités ont décliné (désactivé par défaut : c'est une action automatique). */
  releaseUnused: z.boolean(),
  /** Remplacer une salle refusée pour conflit par une salle équivalente. */
  autoreplace: z.boolean(),
  /** Durée proposée à la planification d'une réunion (minutes). */
  defaultDurationMin: z.number().int().min(15).max(240),
  /** Marge proposée (réunions de 30 minutes ou plus) : commencer plus tard ou finir plus tôt. */
  margin: z.enum(['none', 'start_later', 'end_earlier']),
  /** Invitations ajoutées à l'agenda d'abonnement : toutes, ou seulement après réponse. `autoAddLocked` impose la seconde option à tous. */
  autoAddDefault: z.enum(['all', 'after_response']),
  autoAddLocked: z.boolean(),
  timeInsights: z.boolean(),
  /** Partage par défaut de l'agenda de chacun avec les autres membres. Les administrateurs voient toujours tout. */
  shareDefault: z.enum(['none', 'free_busy', 'all']),
  /** Copie de chaque création, modification et annulation de réunion envoyée à cette adresse (journal). null : désactivé. */
  archiveEmail: email.nullable(),
  /** Lieu de travail : chacun indique où il travaille chaque jour ; rappel configurable. */
  workingLocation: z.boolean(),
  wlBanner: z.enum(['until_set', 'until_dismissed', 'repeat']),
  wlRepeatDays: z.number().int().min(1).max(180),
  wlBannerText: z.string().trim().max(100).nullable().transform(v => v || null),
}).partial().refine(b => Object.keys(b).length > 0, { message: 'Rien à modifier.' })

// Réglages d'agenda de l'organisation (propriétaires et administrateurs). Les champs absents ne changent pas.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const { user } = await requireMember(event, orgId, ['owner', 'admin'])
  const b = await parseBody(event, Body)
  return withOrg(orgId, async (tx) => {
    const cur = await calendarSettings(tx)
    const n = { ...cur, ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) } as typeof cur
    await tx`INSERT INTO calendar_settings (org_id, release_unused, autoreplace, default_duration_min, buffer, auto_add_default, auto_add_locked, time_insights, share_default, archive_email, working_location, wl_banner, wl_repeat_days, wl_banner_text, updated_by)
             VALUES (${orgId}, ${n.releaseUnused}, ${n.autoreplace}, ${n.defaultDurationMin}, ${n.margin}, ${n.autoAddDefault}, ${n.autoAddLocked}, ${n.timeInsights}, ${n.shareDefault}, ${n.archiveEmail}, ${n.workingLocation}, ${n.wlBanner}, ${n.wlRepeatDays}, ${n.wlBannerText}, ${user.id})
             ON CONFLICT (org_id) DO UPDATE SET release_unused = EXCLUDED.release_unused, autoreplace = EXCLUDED.autoreplace, default_duration_min = EXCLUDED.default_duration_min,
               buffer = EXCLUDED.buffer, auto_add_default = EXCLUDED.auto_add_default, auto_add_locked = EXCLUDED.auto_add_locked, time_insights = EXCLUDED.time_insights,
               share_default = EXCLUDED.share_default, archive_email = EXCLUDED.archive_email, working_location = EXCLUDED.working_location, wl_banner = EXCLUDED.wl_banner,
               wl_repeat_days = EXCLUDED.wl_repeat_days, wl_banner_text = EXCLUDED.wl_banner_text, updated_at = now(), updated_by = EXCLUDED.updated_by`
    // L'adresse d'archivage reçoit des données de réunions : son changement est tracé (sans la consigner en clair dans les métadonnées d'autres événements).
    await audit(tx, { orgId, actorId: user.id, action: 'calendar.settings', meta: { fields: Object.keys(b), archive: n.archiveEmail ? 'on' : 'off' } })
    return n
  })
})
