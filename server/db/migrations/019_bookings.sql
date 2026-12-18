-- ZALEKO — migration 019 : réservation de salles et de ressources depuis une réunion.
-- Ajout seul. Une réservation est une ligne par réunion (donc par occurrence d'une série) et par ressource.
-- Le nom de la ressource est copié à la réservation : renommer plus tard ne réécrit pas les réunions passées ni annulées.

ALTER TABLE resources
  ADD COLUMN auto_accept      text NOT NULL DEFAULT 'conflict_free' CHECK (auto_accept IN ('conflict_free', 'all', 'manual')),
  ADD COLUMN share_level      text NOT NULL DEFAULT 'free_busy' CHECK (share_level IN ('free_busy', 'details')),
  ADD COLUMN notify_scheduled boolean NOT NULL DEFAULT false,
  ADD COLUMN notify_changed   boolean NOT NULL DEFAULT false,
  ADD COLUMN notify_cancelled boolean NOT NULL DEFAULT false;

CREATE TABLE resource_managers (
  org_id      uuid NOT NULL,
  resource_id uuid NOT NULL,
  user_id     uuid NOT NULL,
  PRIMARY KEY (resource_id, user_id),
  FOREIGN KEY (org_id, resource_id) REFERENCES resources(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES memberships(org_id, user_id) ON DELETE CASCADE
);

CREATE TABLE call_resources (
  org_id         uuid NOT NULL,
  id             uuid NOT NULL DEFAULT gen_random_uuid(),
  call_id        uuid NOT NULL,
  resource_id    uuid,                                  -- NULL : ressource supprimée depuis (l'historique garde le nom copié)
  name_snapshot  text NOT NULL CHECK (length(name_snapshot) BETWEEN 1 AND 400),
  status         text NOT NULL CHECK (status IN ('pending', 'accepted', 'declined')),
  decline_reason text CHECK (decline_reason IS NULL OR length(decline_reason) <= 300),
  decided_by     uuid,
  decided_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, call_id) REFERENCES calls(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, resource_id) REFERENCES resources(org_id, id)
);
CREATE UNIQUE INDEX call_resources_once ON call_resources (call_id, resource_id) WHERE resource_id IS NOT NULL;
CREATE INDEX call_resources_resource ON call_resources (resource_id, status) WHERE resource_id IS NOT NULL;
CREATE INDEX call_resources_call ON call_resources (call_id);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['resource_managers', 'call_resources'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org())', t);
  END LOOP;
END $$;
