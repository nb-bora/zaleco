-- Réactions par emoji (une par personne et par message) et flux de modifications des messages.
-- `rev` : compteur propre à chaque conversation, incrémenté à chaque modification d'un message déjà envoyé
-- (réaction, puis modification, suppression, épinglage). Les navigateurs le suivent pour recevoir ces changements
-- sans recharger l'historique : « donne-moi les messages modifiés après la révision N ».
ALTER TABLE conversations ADD COLUMN last_rev bigint NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN rev bigint NOT NULL DEFAULT 0;
CREATE INDEX messages_rev ON messages (conversation_id, rev) WHERE rev > 0;

CREATE TABLE message_reactions (
  org_id          uuid NOT NULL,
  conversation_id uuid NOT NULL,
  message_seq     bigint NOT NULL,
  user_id         uuid NOT NULL,
  emoji           text NOT NULL CHECK (length(emoji) BETWEEN 1 AND 32),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, message_seq, user_id),
  FOREIGN KEY (conversation_id, message_seq) REFERENCES messages (conversation_id, seq) ON DELETE CASCADE,
  FOREIGN KEY (org_id, conversation_id) REFERENCES conversations (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES memberships (org_id, user_id)
);
CREATE INDEX message_reactions_msg ON message_reactions (conversation_id, message_seq);

ALTER TABLE message_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_reactions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON message_reactions USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
