-- ZALEKO — migration 003 : e-mails de sécurité.
--   * vérification de l'adresse e-mail (code à 6 chiffres) ;
--   * réinitialisation du mot de passe (jeton à usage unique) ;
--   * appareils connus (alerte de connexion depuis un nouvel appareil) ;
--   * journal des e-mails envoyés (diagnostic, jamais le contenu).
-- Les codes et jetons ne sont stockés que sous forme d'empreinte SHA-256.

ALTER TABLE users ADD COLUMN email_verified_at timestamptz;
ALTER TABLE users ADD COLUMN password_changed_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE email_codes (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('verify_email')),
  code_hash   bytea NOT NULL,
  attempts    int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX email_codes_user ON email_codes (user_id, purpose, created_at DESC);

CREATE TABLE password_resets (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  ip         text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);
CREATE INDEX password_resets_user ON password_resets (user_id, created_at DESC);

CREATE TABLE user_devices (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_hash bytea NOT NULL,
  user_agent  text,
  first_ip    text,
  first_seen  timestamptz NOT NULL DEFAULT now(),
  last_seen   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, device_hash)
);

CREATE TABLE email_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  template   text NOT NULL,
  status     text NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
  error      text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_log_user ON email_log (user_id, template, created_at DESC);

-- Les comptes créés avant cette migration (développement) sont considérés comme vérifiés.
UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL;
