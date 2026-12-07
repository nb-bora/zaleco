-- ZALEKO — migration 002 : durcissement de l'authentification.
--   * distinction connexion / inscription dans les tentatives (limitation séparée) ;
--   * index par IP pour la limitation par adresse ;
--   * sessions « rester connecté » (persistantes) ou limitées à la session du navigateur.

ALTER TABLE auth_attempts
  ADD COLUMN kind text NOT NULL DEFAULT 'login' CHECK (kind IN ('login', 'register'));
CREATE INDEX auth_attempts_ip_idx ON auth_attempts (ip, created_at DESC);

ALTER TABLE sessions ADD COLUMN persistent boolean NOT NULL DEFAULT true;
