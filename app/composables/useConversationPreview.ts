import type { ConversationSummary } from './useConversations'

export interface Preview {
  /** Texte de l'aperçu, sans le préfixe d'auteur. */
  text: string
  /** « Vous », prénom de l'auteur (groupes) ou null. */
  who: string | null
  kind: 'none' | 'text' | 'image' | 'audio' | 'file' | 'encrypted'
}

/** Dernier message d'une conversation, tel qu'on l'affiche dans une liste (jamais de texte déchiffré ici). */
export function conversationPreview(c: ConversationSummary, meId: string | undefined): Preview {
  const l = c.last
  if (!l) return { text: 'Aucun message pour l\'instant', who: null, kind: 'none' }
  const mine = l.senderId === meId
  const who = mine ? 'Vous' : c.kind === 'group' ? (c.members.find(m => m.id === l.senderId)?.displayName.split(/\s+/)[0] ?? null) : null
  if (l.deleted) return { text: 'Message supprimé', who, kind: 'text' }
  if (l.encrypted) return { text: 'Message chiffré', who, kind: 'encrypted' }
  if (l.body) return { text: l.body.replace(/\s+/g, ' ').trim(), who, kind: 'text' }
  const a = l.attachment
  return a === 'audio' ? { text: 'Message vocal', who, kind: 'audio' }
    : a === 'image' ? { text: 'Photo', who, kind: 'image' }
      : a ? { text: 'Fichier', who, kind: 'file' }
        : { text: 'Message', who, kind: 'text' }
}
