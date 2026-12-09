-- ZALEKO — migration 012 : sondages, questions-réponses, présence des participants, réglages de l'hôte (partage, chat).
-- Mêmes règles que 004 : RLS forcée, clés composites incluant org_id. Rien de ce qui est tapé ici n'est chiffré de bout en bout.

ALTER TABLE calls
  ADD COLUMN allow_screen boolean NOT NULL DEFAULT true,
  ADD COLUMN allow_chat   boolean NOT NULL DEFAULT true;

-- ---------------------------------------------------------------- sondages (un seul ouvert à la fois, choix unique)
CREATE TABLE call_polls (
  org_id     uuid NOT NULL,
  id         uuid NOT NULL DEFAULT gen_random_uuid(),
  call_id    uuid NOT NULL,
  question   text NOT NULL CHECK (length(question) BETWEEN 1 AND 200),
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at  timestamptz,
  PRIMARY KEY (id),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, call_id) REFERENCES calls(org_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX call_polls_one_open ON call_polls (call_id) WHERE status = 'open';

CREATE TABLE call_poll_options (
  org_id   uuid NOT NULL,
  poll_id  uuid NOT NULL,
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 5),
  label    text NOT NULL CHECK (length(label) BETWEEN 1 AND 120),
  PRIMARY KEY (poll_id, position),
  FOREIGN KEY (org_id, poll_id) REFERENCES call_polls(org_id, id) ON DELETE CASCADE
);

CREATE TABLE call_poll_votes (
  org_id   uuid NOT NULL,
  poll_id  uuid NOT NULL,
  user_id  uuid NOT NULL,
  position smallint NOT NULL,
  voted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (poll_id, user_id),
  FOREIGN KEY (org_id, poll_id) REFERENCES call_polls(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES memberships(org_id, user_id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------- questions-réponses (votes positifs, réponse et masquage par l'hôte)
CREATE TABLE call_questions (
  org_id      uuid NOT NULL,
  id          uuid NOT NULL DEFAULT gen_random_uuid(),
  call_id     uuid NOT NULL,
  user_id     uuid NOT NULL,
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz,
  hidden_at   timestamptz,
  PRIMARY KEY (id),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, call_id) REFERENCES calls(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES memberships(org_id, user_id) ON DELETE CASCADE
);
CREATE INDEX call_questions_call ON call_questions (org_id, call_id, created_at);

CREATE TABLE call_question_votes (
  org_id      uuid NOT NULL,
  question_id uuid NOT NULL,
  user_id     uuid NOT NULL,
  PRIMARY KEY (question_id, user_id),
  FOREIGN KEY (org_id, question_id) REFERENCES call_questions(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES memberships(org_id, user_id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------- présence (une ligne par entrée dans la salle)
CREATE TABLE call_presence (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id    uuid NOT NULL,
  call_id   uuid NOT NULL,
  user_id   uuid NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at   timestamptz,
  FOREIGN KEY (org_id, call_id) REFERENCES calls(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES memberships(org_id, user_id) ON DELETE CASCADE
);
CREATE INDEX call_presence_call ON call_presence (org_id, call_id, joined_at);
CREATE INDEX call_presence_open ON call_presence (call_id, user_id) WHERE left_at IS NULL;

-- ---------------------------------------------------------------- RLS sur toutes les tables avec org_id
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['call_polls', 'call_poll_options', 'call_poll_votes', 'call_questions', 'call_question_votes', 'call_presence'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org())', t);
  END LOOP;
END $$;
