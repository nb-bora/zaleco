-- ZALEKO — migration 022 : lieu de travail, statuts (absent du bureau, concentration) et rappel de lieu. Ajout seul.

ALTER TABLE calendar_settings
  ADD COLUMN working_location boolean NOT NULL DEFAULT false,
  ADD COLUMN wl_banner        text NOT NULL DEFAULT 'until_set' CHECK (wl_banner IN ('until_set', 'until_dismissed', 'repeat')),
  ADD COLUMN wl_repeat_days   smallint NOT NULL DEFAULT 7 CHECK (wl_repeat_days BETWEEN 1 AND 180),
  ADD COLUMN wl_banner_text   text CHECK (wl_banner_text IS NULL OR char_length(wl_banner_text) <= 100);

ALTER TABLE user_calendar_prefs ADD COLUMN wl_dismissed_at timestamptz;

CREATE TABLE working_locations (
  org_id      uuid NOT NULL,
  user_id     uuid NOT NULL,
  day         date NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('home', 'office', 'other')),
  building_id uuid,
  label       text CHECK (label IS NULL OR char_length(label) <= 100),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id, day),
  FOREIGN KEY (org_id, user_id) REFERENCES memberships(org_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, building_id) REFERENCES buildings (org_id, id) ON DELETE RESTRICT,
  CONSTRAINT wl_building_only_office CHECK (building_id IS NULL OR kind = 'office')
);
CREATE INDEX working_locations_day ON working_locations (org_id, day);
ALTER TABLE working_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE working_locations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON working_locations USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());

CREATE TABLE user_status_blocks (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL,
  user_id    uuid NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('ooo', 'focus')),
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz NOT NULL,
  message    text CHECK (message IS NULL OR char_length(message) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, user_id) REFERENCES memberships(org_id, user_id) ON DELETE CASCADE,
  CONSTRAINT status_block_range CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '366 days')
);
CREATE INDEX user_status_blocks_user ON user_status_blocks (org_id, user_id, ends_at);
ALTER TABLE user_status_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_status_blocks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON user_status_blocks USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
