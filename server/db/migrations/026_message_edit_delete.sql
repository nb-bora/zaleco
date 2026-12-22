-- Modifier et supprimer un message.
--  - modification : le texte est remplacé, `edited_at` garde la date (affichée « modifié »).
--  - suppression pour tous : le message devient une pierre tombale (texte, chiffré, pièces jointes et réactions effacés) ;
--    la ligne reste pour garder l'ordre et les citations (« Message supprimé »).
--  - suppression pour moi : le message est masqué pour une seule personne.
ALTER TABLE messages ADD COLUMN edited_at timestamptz;
ALTER TABLE messages ADD COLUMN deleted_at timestamptz;
ALTER TABLE messages ADD COLUMN deleted_by uuid;
ALTER TABLE messages ADD CONSTRAINT messages_deleted_empty CHECK (deleted_at IS NULL OR (body = '' AND ciphertext IS NULL));

CREATE TABLE message_hidden (
  org_id          uuid NOT NULL,
  conversation_id uuid NOT NULL,
  message_seq     bigint NOT NULL,
  user_id         uuid NOT NULL,
  hidden_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, message_seq, user_id),
  FOREIGN KEY (conversation_id, message_seq) REFERENCES messages (conversation_id, seq) ON DELETE CASCADE,
  FOREIGN KEY (org_id, conversation_id) REFERENCES conversations (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES memberships (org_id, user_id)
);

ALTER TABLE message_hidden ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_hidden FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON message_hidden USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
