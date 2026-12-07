-- ZALEKO — migration 001 : identité, sessions, organisations, conversations, messages.
-- Règles issues du prototype 1 (RLS) :
--   * RLS activée ET forcée sur toutes les tables de données d'organisation ;
--   * contexte d'organisation lu via app.current_org() (NULLIF => absence = aucune ligne) ;
--   * clés étrangères composites (org_id, ...) ; unicités incluant org_id ;
--   * pas de vue sans security_invoker, pas de fonction SECURITY DEFINER.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE FUNCTION app_current_org() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.org_id', true), '')::uuid $$;

-- ---------------------------------------------------------------- identité (globale)
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  display_name  text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_lower CHECK (email = lower(email))
);
CREATE UNIQUE INDEX users_email_key ON users (email);

CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   bytea NOT NULL UNIQUE,
  user_agent   text,
  ip           text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);
CREATE INDEX sessions_user_idx ON sessions (user_id) WHERE revoked_at IS NULL;

-- Tentatives de connexion (limitation des essais, fonctionne aussi en serverless).
CREATE TABLE auth_attempts (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email      text NOT NULL,
  ip         text,
  success    boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_attempts_email_idx ON auth_attempts (email, created_at DESC);

-- ---------------------------------------------------------------- organisations (tenancy)
CREATE TABLE organizations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  kind       text NOT NULL CHECK (kind IN ('personal', 'team')),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX memberships_user_idx ON memberships (user_id);

-- ---------------------------------------------------------------- données d'organisation (RLS)
CREATE TABLE conversations (
  org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id         uuid NOT NULL DEFAULT gen_random_uuid(),
  kind       text NOT NULL CHECK (kind IN ('direct', 'group')),
  title      text CHECK (title IS NULL OR length(title) BETWEEN 1 AND 80),
  dm_key     text,                       -- paire d'utilisateurs triée, pour l'unicité des directs
  created_by uuid NOT NULL,
  last_seq   bigint NOT NULL DEFAULT 0,  -- séquence par conversation (ordre des messages)
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, created_by) REFERENCES memberships(org_id, user_id),
  CHECK ((kind = 'direct') = (dm_key IS NOT NULL))
);
CREATE UNIQUE INDEX conversations_dm_key ON conversations (org_id, dm_key) WHERE dm_key IS NOT NULL;
CREATE INDEX conversations_recent ON conversations (org_id, updated_at DESC);

CREATE TABLE conversation_members (
  org_id          uuid NOT NULL,
  conversation_id uuid NOT NULL,
  user_id         uuid NOT NULL,
  role            text NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  last_read_seq   bigint NOT NULL DEFAULT 0,
  joined_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, user_id),
  FOREIGN KEY (org_id, conversation_id) REFERENCES conversations(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES memberships(org_id, user_id) ON DELETE CASCADE
);
CREATE INDEX conversation_members_user ON conversation_members (org_id, user_id);

CREATE TABLE messages (
  org_id          uuid NOT NULL,
  conversation_id uuid NOT NULL,
  seq             bigint NOT NULL,
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  sender_id       uuid NOT NULL,
  client_msg_id   uuid NOT NULL,         -- fourni par l'appareil : idempotence des envois
  body            text NOT NULL CHECK (length(body) BETWEEN 1 AND 8000),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, seq),
  UNIQUE (conversation_id, sender_id, client_msg_id),
  FOREIGN KEY (org_id, conversation_id) REFERENCES conversations(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, sender_id) REFERENCES memberships(org_id, user_id)
);

-- Journal d'audit (ajout seul).
CREATE TABLE audit_log (
  id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id   uuid,
  actor_id uuid,
  action   text NOT NULL,
  target   text,
  meta     jsonb NOT NULL DEFAULT '{}',
  at       timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- isolation
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['conversations', 'conversation_members', 'messages'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (org_id = app_current_org()) '
                   'WITH CHECK (org_id = app_current_org())', t);
  END LOOP;
END $$;
