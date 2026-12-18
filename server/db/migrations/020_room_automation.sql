-- ZALEKO — migration 020 : automatisations des salles (remplacement, libération), résumé quotidien, réglages d'agenda de l'organisation.
-- Ajout seul. `calendar_settings` est le point d'ancrage des réglages d'agenda de l'organisation (une ligne par organisation, créée à la demande).

CREATE TABLE calendar_settings (
  org_id         uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  release_unused boolean NOT NULL DEFAULT false,   -- libérer les salles quand tous les invités ont décliné (opt-in : action automatique)
  autoreplace    boolean NOT NULL DEFAULT true,    -- remplacer une salle refusée pour conflit par une salle équivalente
  updated_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     uuid
);
ALTER TABLE calendar_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON calendar_settings USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
-- La tâche planifiée (app.cron = 'on') ne lit que la liste des organisations qui ont activé la libération automatique.
CREATE POLICY cron_settings_read ON calendar_settings FOR SELECT USING (app_is_cron());

ALTER TABLE resources
  ADD COLUMN exempt_release boolean NOT NULL DEFAULT false,   -- jamais libérée automatiquement
  ADD COLUMN notify_daily   boolean NOT NULL DEFAULT false,   -- planning du jour par e-mail aux gestionnaires
  ADD COLUMN daily_sent_on  date;

-- Planning quotidien : la tâche planifiée repère les ressources abonnées et marque l'envoi (une fois par jour).
CREATE POLICY cron_daily_read ON resources FOR SELECT USING (app_is_cron() AND notify_daily);
CREATE POLICY cron_daily_mark ON resources FOR UPDATE USING (app_is_cron() AND notify_daily) WITH CHECK (app_is_cron());

ALTER TABLE call_resources
  ADD COLUMN auto_action   text CHECK (auto_action IN ('released', 'replaced')),
  ADD COLUMN replaced_name text CHECK (replaced_name IS NULL OR length(replaced_name) <= 400);
