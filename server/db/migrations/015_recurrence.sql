-- ZALEKO — migration 015 : réunions récurrentes.
-- Une série (call_series) porte la règle ; chaque occurrence reste une ligne de `calls`, avec son code, ses invités,
-- ses rappels et son enregistrement. Ajout seul : aucune ligne existante n'est modifiée.

CREATE TABLE call_series (
  org_id       uuid NOT NULL,
  id           uuid NOT NULL DEFAULT gen_random_uuid(),
  created_by   uuid NOT NULL,
  freq         text NOT NULL CHECK (freq IN ('daily', 'weekly', 'monthly')),
  interval_n   smallint NOT NULL CHECK (interval_n BETWEEN 1 AND 12),
  weekdays     smallint[] NOT NULL DEFAULT '{}' CHECK (cardinality(weekdays) <= 7),   -- hebdomadaire : 0 = lundi … 6 = dimanche
  time_of_day  text NOT NULL CHECK (time_of_day ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),   -- heure murale dans le fuseau de la série
  tz           text NOT NULL CHECK (length(tz) BETWEEN 3 AND 64),
  starts_on    date NOT NULL,                                                           -- première occurrence (date calendaire)
  until_on     date,
  count_n      smallint CHECK (count_n BETWEEN 2 AND 60),
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  PRIMARY KEY (id),
  UNIQUE (org_id, id),
  CONSTRAINT call_series_one_end CHECK ((until_on IS NULL) <> (count_n IS NULL)),
  FOREIGN KEY (org_id, created_by) REFERENCES memberships(org_id, user_id) ON DELETE CASCADE
);

ALTER TABLE call_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_series FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON call_series USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());

ALTER TABLE calls
  ADD COLUMN series_id      uuid,
  ADD COLUMN original_start timestamptz,                  -- date prévue de l'occurrence (RECURRENCE-ID), même si on l'a déplacée
  ADD COLUMN series_detached boolean NOT NULL DEFAULT false, -- occurrence déplacée ou modifiée individuellement
  ADD CONSTRAINT calls_series_fk FOREIGN KEY (org_id, series_id) REFERENCES call_series(org_id, id) ON DELETE CASCADE,
  ADD CONSTRAINT calls_series_start CHECK ((series_id IS NULL) = (original_start IS NULL));
CREATE UNIQUE INDEX calls_series_occurrence ON calls (org_id, series_id, original_start) WHERE series_id IS NOT NULL;
CREATE INDEX calls_series ON calls (org_id, series_id) WHERE series_id IS NOT NULL;
