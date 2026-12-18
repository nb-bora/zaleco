-- ZALEKO — migration 023 : agendas de groupe (équipes, projets) auxquels on rattache des réunions. Ajout seul.

CREATE TABLE calendar_groups (
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id          uuid NOT NULL DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  description text CHECK (description IS NULL OR char_length(description) <= 500),
  timezone    text NOT NULL,
  visibility  text NOT NULL DEFAULT 'members' CHECK (visibility IN ('org', 'members')),  -- org : tous les membres de l'organisation le voient
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  UNIQUE (id)
);
CREATE UNIQUE INDEX calendar_groups_name ON calendar_groups (org_id, lower(name));

CREATE TABLE calendar_group_members (
  org_id   uuid NOT NULL,
  group_id uuid NOT NULL,
  user_id  uuid NOT NULL,
  role     text NOT NULL DEFAULT 'member' CHECK (role IN ('manager', 'member')),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id),
  FOREIGN KEY (org_id, group_id) REFERENCES calendar_groups (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES memberships (org_id, user_id) ON DELETE CASCADE
);
CREATE INDEX calendar_group_members_user ON calendar_group_members (org_id, user_id);

ALTER TABLE calls ADD COLUMN group_id uuid;
ALTER TABLE calls ADD CONSTRAINT calls_group_fk FOREIGN KEY (org_id, group_id) REFERENCES calendar_groups (org_id, id) ON DELETE RESTRICT;
CREATE INDEX calls_group ON calls (org_id, group_id, scheduled_at) WHERE group_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['calendar_groups', 'calendar_group_members'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org())', t);
  END LOOP;
END $$;
