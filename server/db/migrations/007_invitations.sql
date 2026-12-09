-- ZALEKO — migration 007 : invitations à rejoindre une organisation (avec ou sans compte existant).
-- Le jeton n'est jamais stocké : seule son empreinte SHA-256 l'est. Les statuts sont définitifs sauf
-- PENDING (qui devient ACCEPTED / REJECTED / EXPIRED / REVOKED) et EXPIRED (qui peut être rouvert par un renvoi).
--
-- RLS : la table porte org_id, donc RLS forcée comme les autres. Trois portes d'accès, toutes posées par le
-- serveur dans la transaction (set_config(..., true)) :
--   * app.org_id       : l'organisation qui invite voit ses invitations ;
--   * app.invite_hash  : le détenteur du lien (empreinte du jeton) voit cette seule invitation ;
--   * app.user_email   : un compte vérifié voit les invitations adressées à son adresse.

CREATE FUNCTION app_current_invite() RETURNS bytea
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT decode(NULLIF(current_setting('app.invite_hash', true), ''), 'hex') $$;

CREATE FUNCTION app_current_email() RETURNS text
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.user_email', true), '') $$;

CREATE TABLE org_invitations (
  org_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id           uuid NOT NULL DEFAULT gen_random_uuid(),
  email        text NOT NULL CHECK (email = lower(email) AND length(email) <= 254),
  role         text NOT NULL CHECK (role IN ('admin', 'member')),
  status       text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'REVOKED')),
  token_hash   bytea NOT NULL UNIQUE,
  invited_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  sends        int NOT NULL DEFAULT 1 CHECK (sends >= 1),
  delivery     text NOT NULL DEFAULT 'pending' CHECK (delivery IN ('pending', 'sent', 'failed')),
  resolved_at  timestamptz,
  accepted_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (id),
  UNIQUE (org_id, id),
  CHECK ((status = 'PENDING') = (resolved_at IS NULL))
);
-- Pas deux invitations en attente pour la même adresse dans la même organisation.
CREATE UNIQUE INDEX org_invitations_one_pending ON org_invitations (org_id, email) WHERE status = 'PENDING';
CREATE INDEX org_invitations_org ON org_invitations (org_id, created_at DESC);
CREATE INDEX org_invitations_email ON org_invitations (email, created_at DESC);

ALTER TABLE org_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_invitations FORCE ROW LEVEL SECURITY;
CREATE POLICY invitation_access ON org_invitations
  USING (org_id = app_current_org() OR token_hash = app_current_invite() OR email = app_current_email())
  WITH CHECK (org_id = app_current_org() OR token_hash = app_current_invite() OR email = app_current_email());

-- Limitation des essais sur les liens d'invitation (jetons inconnus), comme pour la connexion et l'inscription.
ALTER TABLE auth_attempts DROP CONSTRAINT auth_attempts_kind_check;
ALTER TABLE auth_attempts ADD CONSTRAINT auth_attempts_kind_check CHECK (kind IN ('login', 'register', 'invite'));
