import { z } from 'zod'
import { officeInfo } from '../../../../../../../shared/utils/office'

const Body = z.object({ mobile: z.boolean().default(false), dark: z.boolean().default(false) })

// Prépare l'ouverture d'un document dans l'éditeur : droits, session commune et configuration signée.
export default defineEventHandler(async (event) => {
  const orgId = uuidParam(event, 'orgId')
  const id = uuidParam(event, 'itemId')
  const { user } = await requireMember(event, orgId)
  const { mobile, dark } = await parseBody(event, Body)
  const o = requireOffice()

  const r = await withOrg(orgId, async (tx) => {
    await lockDrive(tx, orgId)
    const it = await requireItem(tx, id, user.id)
    const info = officeInfo(it) ?? attachmentError(415, 'NOT_OFFICE', 'Ce type de fichier ne s\'ouvre pas dans l\'éditeur.')
    const u = await driveUsage(tx, orgId, user.id)
    const mayEdit = info.editable && it.rank >= EDITOR
    // Espace plein : on ouvre en lecture plutôt que de laisser commencer un travail qui grossirait encore la base.
    const full = mayEdit && u.used >= u.limit
    // Téléphone : l'édition Community d'ONLYOFFICE n'y permet que la lecture. On l'annonce nous-mêmes, sans ouvrir de session de modification.
    const edit = mayEdit && !full && !mobile
    const [live] = await tx`SELECT key FROM drive_edit_sessions WHERE item_id = ${id}`
    // Un lecteur rejoint la session en cours (il voit les modifications en direct) ; sinon il lit la version enregistrée, sans ouvrir de session.
    const key = edit ? await openSession(tx, orgId, id) : (live?.key as string | undefined) ?? it.version_id!
    const [owner] = await tx`SELECT display_name FROM users WHERE id = ${it.owner_id}`
    return { it, info, edit, mayEdit, key, full, owner: owner?.display_name as string | undefined }
  })

  const config = {
    type: mobile ? 'mobile' : 'desktop',
    documentType: r.info.kind,
    document: {
      fileType: r.info.ext,
      key: r.key,
      title: r.it.name,
      url: contentUrl(o, orgId, id, r.it.version_id!),
      info: { owner: r.owner },
      permissions: { edit: r.edit, comment: r.edit, review: r.edit, fillForms: r.edit, download: true, print: true, copy: true, chat: r.edit },
    },
    editorConfig: {
      mode: r.edit ? 'edit' : 'view',
      callbackUrl: callbackUrl(o, orgId, id, r.key),
      lang: 'fr',
      region: 'fr-FR',
      user: { id: user.id, name: user.displayName },
      customization: {
        forcesave: true, // le bouton Enregistrer range aussitôt une copie dans ZALEKO
        close: { visible: true, text: 'Fermer' },
        uiTheme: dark ? 'theme-night' : 'theme-white',
        anonymous: { request: false },
        feedback: false,
        mentionShare: false,
      },
    },
  }
  return { office: o.url, config: { ...config, token: signJwt(config, o.secret, 12 * 3600) }, name: r.it.name, parentId: r.it.parent_id, editing: r.edit, readOnlyReason: r.full ? 'quota' : r.mayEdit && mobile ? 'mobile' : r.info.convertTo && r.it.rank >= VIEWER ? 'format' : null }
})
