-- ZALEKO — migration 010 : réunions planifiées, enregistrements, salles de groupe.
-- Mêmes règles que 004 : RLS forcée, clés composites incluant org_id. Le média ne passe jamais par ces tables,
-- sauf les enregistrements, stockés par morceaux (comme les pièces jointes : zéro service payant ; à déplacer vers un stockage objet à grande échelle).

-- ---------------------------------------------------------------- planification
ALTER TABLE calls
  ADD COLUMN scheduled_at   timestamptz,                  -- NULL = réunion instantanée
  ADD COLUMN duration_min   integer CHECK (duration_min IS NULL OR duration_min BETWEEN 5 AND 720),
  ADD COLUMN description    text CHECK (description IS NULL OR length(description) <= 2000),
  ADD COLUMN cancelled_at   timestamptz,
  ADD COLUMN reminder_sent_at timestamptz,
  ADD CONSTRAINT calls_duration_needs_schedule CHECK (scheduled_at IS NOT NULL OR duration_min IS NULL);
CREATE INDEX calls_scheduled ON calls (org_id, scheduled_at) WHERE scheduled_at IS NOT NULL AND cancelled_at IS NULL;
CREATE INDEX calls_reminder_due ON calls (scheduled_at) WHERE scheduled_at IS NOT NULL AND cancelled_at IS NULL AND ended_at IS NULL AND reminder_sent_at IS NULL;

CREATE TABLE call_invitees (
  org_id     uuid NOT NULL,
  call_id    uuid NOT NULL,
  user_id    uuid NOT NULL,
  rsvp       text NOT NULL DEFAULT 'pending' CHECK (rsvp IN ('pending', 'yes', 'no', 'maybe')),
  invited_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (call_id, user_id),
  FOREIGN KEY (org_id, call_id) REFERENCES calls(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES memberships(org_id, user_id) ON DELETE CASCADE
);
CREATE INDEX call_invitees_user ON call_invitees (user_id);

-- ---------------------------------------------------------------- enregistrement
CREATE TABLE call_recordings (
  org_id        uuid NOT NULL,
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  call_id       uuid NOT NULL,
  started_by    uuid NOT NULL,
  started_at    timestamptz NOT NULL DEFAULT now(),
  stopped_at    timestamptz,
  last_chunk_at timestamptz,
  status        text NOT NULL DEFAULT 'recording' CHECK (status IN ('recording', 'ready', 'failed')),
  mime          text NOT NULL CHECK (mime IN ('video/webm', 'video/mp4', 'audio/webm')),
  size          bigint NOT NULL DEFAULT 0,
  chunk_count   integer NOT NULL DEFAULT 0,
  duration_ms   integer,
  deleted_at    timestamptz,
  PRIMARY KEY (id),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, call_id) REFERENCES calls(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, started_by) REFERENCES memberships(org_id, user_id)
);
-- Un seul enregistrement actif par réunion.
CREATE UNIQUE INDEX call_recordings_one_active ON call_recordings (call_id) WHERE status = 'recording';
CREATE INDEX call_recordings_call ON call_recordings (org_id, call_id, started_at DESC);

CREATE TABLE call_recording_chunks (
  org_id       uuid NOT NULL,
  recording_id uuid NOT NULL,
  n            integer NOT NULL CHECK (n >= 0),
  data         bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 8388608),
  PRIMARY KEY (recording_id, n),
  FOREIGN KEY (org_id, recording_id) REFERENCES call_recordings(org_id, id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------- salles de groupe
ALTER TABLE calls
  ADD COLUMN breakouts_status      text NOT NULL DEFAULT 'none' CHECK (breakouts_status IN ('none', 'draft', 'open')),
  ADD COLUMN breakouts_closing_at  timestamptz,           -- fin du compte à rebours de fermeture
  ADD COLUMN breakouts_self_select boolean NOT NULL DEFAULT false,
  ADD COLUMN breakouts_message     text CHECK (breakouts_message IS NULL OR length(breakouts_message) <= 300),
  ADD COLUMN breakouts_message_at  timestamptz;

CREATE TABLE call_breakouts (
  org_id     uuid NOT NULL,
  id         uuid NOT NULL DEFAULT gen_random_uuid(),
  call_id    uuid NOT NULL,
  position   integer NOT NULL CHECK (position BETWEEN 1 AND 30),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  PRIMARY KEY (id),
  UNIQUE (org_id, id),
  UNIQUE (call_id, position),
  FOREIGN KEY (org_id, call_id) REFERENCES calls(org_id, id) ON DELETE CASCADE
);

CREATE TABLE call_breakout_members (
  org_id       uuid NOT NULL,
  call_id      uuid NOT NULL,
  breakout_id  uuid NOT NULL,
  user_id      uuid NOT NULL,
  PRIMARY KEY (call_id, user_id),                          -- une seule salle de groupe par personne
  FOREIGN KEY (org_id, breakout_id) REFERENCES call_breakouts(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES memberships(org_id, user_id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------- isolation
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['call_invitees', 'call_recordings', 'call_recording_chunks', 'call_breakouts', 'call_breakout_members'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org())', t);
  END LOOP;
END $$;

-- Rappels de réunion : la tâche planifiée tourne sans organisation courante. Elle reçoit un accès limité AUX LIGNES concernées
-- (app.cron = 'on') : les réunions planifiées, ni annulées ni terminées, et leurs invités en lecture. La RLS ne restreint pas les
-- colonnes : seul le code de sendDueReminders() met à jour « reminder_sent_at ».
CREATE FUNCTION app_is_cron() RETURNS boolean
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT COALESCE(current_setting('app.cron', true), '') = 'on' $$;

-- (La lecture n'exige pas « reminder_sent_at IS NULL » : après le marquage, RETURNING relit la ligne mise à jour.)
CREATE POLICY cron_reminder_read ON calls FOR SELECT
  USING (app_is_cron() AND scheduled_at IS NOT NULL AND cancelled_at IS NULL AND ended_at IS NULL);
CREATE POLICY cron_reminder_mark ON calls FOR UPDATE
  USING (app_is_cron() AND scheduled_at IS NOT NULL AND cancelled_at IS NULL AND ended_at IS NULL AND reminder_sent_at IS NULL)
  WITH CHECK (app_is_cron());
CREATE POLICY cron_invitees_read ON call_invitees FOR SELECT USING (app_is_cron());
