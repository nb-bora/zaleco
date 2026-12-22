-- Favoris : messages marqués d'une étoile, propres à chaque personne (personne d'autre ne le voit).
CREATE TABLE message_stars (
  org_id          uuid NOT NULL,
  conversation_id uuid NOT NULL,
  message_seq     bigint NOT NULL,
  user_id         uuid NOT NULL,
  starred_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, message_seq, user_id),
  FOREIGN KEY (conversation_id, message_seq) REFERENCES messages (conversation_id, seq) ON DELETE CASCADE,
  FOREIGN KEY (org_id, conversation_id) REFERENCES conversations (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES memberships (org_id, user_id)
);
CREATE INDEX message_stars_user_idx ON message_stars (org_id, user_id, starred_at DESC);

ALTER TABLE message_stars ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_stars FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON message_stars USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
