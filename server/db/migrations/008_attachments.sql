-- ZALEKO — migration 008 : pièces jointes des messages (images, fichiers, messages vocaux).
-- Stockage dans PostgreSQL (bytea) : zéro service payant, mêmes garanties d'isolation (RLS forcée, clés composites).
-- Limite de 10 Mo par fichier. À grande échelle, déplacer `data` vers un stockage objet (S3/R2) en gardant cette table pour les métadonnées.

-- Un message peut ne contenir qu'une pièce jointe (texte vide).
ALTER TABLE messages DROP CONSTRAINT messages_body_check;
ALTER TABLE messages ADD CONSTRAINT messages_body_check CHECK (length(body) BETWEEN 0 AND 8000);

CREATE TABLE attachments (
  org_id          uuid NOT NULL,
  conversation_id uuid NOT NULL,
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  uploader_id     uuid NOT NULL,
  message_seq     bigint,                       -- NULL tant que le message n'est pas envoyé (puis nettoyé après 1 h)
  kind            text NOT NULL CHECK (kind IN ('image', 'audio', 'file')),
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  mime            text NOT NULL CHECK (length(mime) <= 100),
  size            integer NOT NULL CHECK (size BETWEEN 1 AND 10485760),
  width           integer CHECK (width BETWEEN 1 AND 20000),
  height          integer CHECK (height BETWEEN 1 AND 20000),
  duration_ms     integer CHECK (duration_ms BETWEEN 1 AND 3600000),
  waveform        smallint[] CHECK (waveform IS NULL OR cardinality(waveform) <= 64),
  data            bytea NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, conversation_id) REFERENCES conversations(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, uploader_id) REFERENCES memberships(org_id, user_id),
  FOREIGN KEY (conversation_id, message_seq) REFERENCES messages(conversation_id, seq) ON DELETE CASCADE
);
CREATE INDEX attachments_message ON attachments (conversation_id, message_seq) WHERE message_seq IS NOT NULL;
CREATE INDEX attachments_orphans ON attachments (created_at) WHERE message_seq IS NULL;
CREATE INDEX attachments_uploader ON attachments (org_id, uploader_id, created_at DESC);

ALTER TABLE attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE attachments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON attachments USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
