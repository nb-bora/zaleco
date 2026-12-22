// Règles de la messagerie partagées par le serveur (qui les applique) et le navigateur (qui n'affiche l'action que si elle est permise).

/** Un message peut être modifié par son auteur pendant ce délai après son envoi. */
export const MESSAGE_EDIT_WINDOW_MIN = 15

/** Nombre maximal de messages épinglés par conversation. */
export const MAX_PINNED_MESSAGES = 3
