-- ZALEKO — migration 032 : modification en ligne des documents (serveur ONLYOFFICE). Ajout seul.
--  * drive_edit_sessions : une ligne par document en cours de modification. La clé identifie la session commune à toutes les personnes
--    qui l'ont ouvert ; elle change une fois la session terminée et enregistrée (règle du serveur de documents).
--  * drive_versions.edit_key : session qui a produit cette version. Les enregistrements successifs d'une même session remplacent
--    une seule version, au lieu d'en créer une à chaque fois.

CREATE TABLE drive_edit_sessions (
  org_id     uuid NOT NULL,
  item_id    uuid NOT NULL PRIMARY KEY,
  key        text NOT NULL UNIQUE,
  users      uuid[] NOT NULL DEFAULT '{}',   -- personnes connectées, d'après le serveur de documents
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, item_id) REFERENCES drive_items (org_id, id) ON DELETE CASCADE
);
ALTER TABLE drive_edit_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE drive_edit_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON drive_edit_sessions USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());

ALTER TABLE drive_versions ADD COLUMN edit_key text;
CREATE INDEX drive_versions_edit ON drive_versions (item_id, edit_key) WHERE edit_key IS NOT NULL;
