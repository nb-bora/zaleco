-- ZALEKO — migration 004 : appels et réunions (salles LiveKit).
-- Le média ne passe jamais par la base : seule la salle (qui, quand, depuis quelle discussion) est enregistrée.
-- Mêmes règles que 001 : RLS forcée, clés composites incluant org_id.

CREATE TABLE calls (
  org_id          uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  code            text NOT NULL CHECK (code ~ '^[a-z]{3}-[a-z]{4}-[a-z]{3}$'),
  title           text CHECK (title IS NULL OR length(title) BETWEEN 1 AND 80),
  conversation_id uuid,                       -- appel lancé depuis une discussion : réservé à ses participants
  created_by      uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  ended_at        timestamptz,
  PRIMARY KEY (id),
  UNIQUE (org_id, id),
  UNIQUE (org_id, code),
  FOREIGN KEY (org_id, created_by) REFERENCES memberships(org_id, user_id),
  FOREIGN KEY (org_id, conversation_id) REFERENCES conversations(org_id, id) ON DELETE CASCADE
);
CREATE INDEX calls_active ON calls (org_id, created_at DESC) WHERE ended_at IS NULL;
CREATE INDEX calls_conversation ON calls (org_id, conversation_id) WHERE conversation_id IS NOT NULL;

ALTER TABLE calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE calls FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON calls USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
