-- ZALEKO — migration 005 : journal d'envoi des e-mails (acheminement et adresses de test).
-- 'suppressed' : adresse réservée aux tests (.local, .test…) sans serveur de capture : jamais envoyée à un vrai fournisseur.
ALTER TABLE email_log DROP CONSTRAINT IF EXISTS email_log_status_check;
ALTER TABLE email_log ADD CONSTRAINT email_log_status_check CHECK (status IN ('sent', 'failed', 'skipped', 'suppressed'));
ALTER TABLE email_log ADD COLUMN IF NOT EXISTS route text CHECK (route IN ('smtp', 'capture'));

-- Demandes « mot de passe oublié » (compte existant ou non) : limites par IP et par adresse, sans stocker l'adresse en clair.
CREATE TABLE forgot_requests (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ip         text,
  email_hash bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX forgot_requests_ip ON forgot_requests (ip, created_at DESC);
CREATE INDEX forgot_requests_email ON forgot_requests (email_hash, created_at DESC);
