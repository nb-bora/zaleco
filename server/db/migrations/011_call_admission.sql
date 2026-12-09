-- ZALEKO — migration 011 : salle d'attente, verrouillage et admission des participants.
-- Une ligne par personne et par réunion : l'état d'admission est durable (un participant admis qui sort peut revenir
-- sans attendre ; un participant retiré ne peut plus entrer sans nouvelle demande acceptée par l'organisateur).
-- Mêmes règles que 004 : RLS forcée, clés composites incluant org_id.

ALTER TABLE calls
  ADD COLUMN waiting_room boolean NOT NULL DEFAULT false,
  ADD COLUMN locked       boolean NOT NULL DEFAULT false;

CREATE TABLE call_admissions (
  org_id       uuid NOT NULL,
  call_id      uuid NOT NULL,
  user_id      uuid NOT NULL,
  status       text NOT NULL CHECK (status IN ('waiting', 'admitted', 'denied', 'removed')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_at   timestamptz,
  PRIMARY KEY (call_id, user_id),
  FOREIGN KEY (org_id, call_id) REFERENCES calls(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES memberships(org_id, user_id) ON DELETE CASCADE
);
CREATE INDEX call_admissions_waiting ON call_admissions (org_id, call_id) WHERE status = 'waiting';

ALTER TABLE call_admissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_admissions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON call_admissions USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
