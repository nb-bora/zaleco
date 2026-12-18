-- ZALEKO — migration 021 : réglages d'agenda de l'organisation (durée par défaut, marge, ajout des invitations, partage, archivage, indicateurs)
-- et préférences personnelles qui les surchargent. Ajout seul.

ALTER TABLE calendar_settings
  ADD COLUMN default_duration_min smallint NOT NULL DEFAULT 60 CHECK (default_duration_min BETWEEN 15 AND 240),
  ADD COLUMN buffer              text NOT NULL DEFAULT 'none' CHECK (buffer IN ('none', 'start_later', 'end_earlier')),
  ADD COLUMN auto_add_default    text NOT NULL DEFAULT 'all' CHECK (auto_add_default IN ('all', 'after_response')),
  ADD COLUMN auto_add_locked     boolean NOT NULL DEFAULT false,      -- vrai : chacun doit répondre avant que l'invitation entre dans son agenda
  ADD COLUMN time_insights       boolean NOT NULL DEFAULT true,
  ADD COLUMN share_default       text NOT NULL DEFAULT 'free_busy' CHECK (share_default IN ('none', 'free_busy', 'all')),
  ADD COLUMN archive_email       text CHECK (archive_email IS NULL OR (length(archive_email) <= 254 AND archive_email ~ '^[^[:space:]@]+@[^[:space:]@.]+(\.[^[:space:]@.]+)+$'));

CREATE TABLE user_calendar_prefs (
  org_id        uuid NOT NULL,
  user_id       uuid NOT NULL,
  buffer        text CHECK (buffer IN ('none', 'start_later', 'end_earlier')),
  auto_add      text CHECK (auto_add IN ('all', 'after_response')),
  share_level   text CHECK (share_level IN ('none', 'free_busy', 'all')),
  time_insights boolean,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id),
  FOREIGN KEY (org_id, user_id) REFERENCES memberships(org_id, user_id) ON DELETE CASCADE
);
ALTER TABLE user_calendar_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_calendar_prefs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON user_calendar_prefs USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
