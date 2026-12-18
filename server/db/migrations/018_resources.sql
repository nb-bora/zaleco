-- ZALEKO — migration 018 : bâtiments, équipements et ressources réservables (salles, véhicules, matériel).
-- Ajout seul. Limites (par organisation) appliquées par l'API : 10 000 bâtiments, 100 équipements, 10 000 ressources.

CREATE TABLE buildings (
  org_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id           uuid NOT NULL DEFAULT gen_random_uuid(),
  code         text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._ -]{0,63}$'),          -- « Building Id » (ex. SF-MAIN), cité par les ressources
  name         text CHECK (name IS NULL OR length(name) BETWEEN 1 AND 100),
  address_lines text[] NOT NULL CHECK (cardinality(address_lines) BETWEEN 1 AND 5),         -- 5 lignes au plus, 80 caractères chacune (vérifié par l'API)
  sublocality  text CHECK (sublocality IS NULL OR length(sublocality) <= 80),
  locality     text CHECK (locality IS NULL OR length(locality) <= 80),
  admin_area   text CHECK (admin_area IS NULL OR length(admin_area) <= 80),
  postal_code  text CHECK (postal_code IS NULL OR length(postal_code) <= 20),
  country      text NOT NULL CHECK (length(country) BETWEEN 2 AND 80),
  floors       text[] NOT NULL CHECK (cardinality(floors) BETWEEN 1 AND 200),               -- dans l'ordre d'affichage, ex. {Lobby,M,2,3}
  description  text CHECK (description IS NULL OR length(description) <= 1000),             -- visible des administrateurs seulement
  latitude     numeric(9, 6) CHECK (latitude BETWEEN -90 AND 90),
  longitude    numeric(9, 6) CHECK (longitude BETWEEN -180 AND 180),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  UNIQUE (org_id, code),
  CONSTRAINT buildings_geo_pair CHECK ((latitude IS NULL) = (longitude IS NULL))
);

CREATE TABLE resource_features (
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id          uuid NOT NULL DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 60 AND name !~ '[,\r\n]'),
  kind        text NOT NULL DEFAULT 'other' CHECK (kind IN ('other', 'videoconference', 'telephony')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id)
);
CREATE UNIQUE INDEX resource_features_name ON resource_features (org_id, lower(name));

CREATE TABLE resources (
  org_id            uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id                uuid NOT NULL DEFAULT gen_random_uuid(),                                -- « Resource Id »
  name              text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  category          text NOT NULL CHECK (category IN ('conference_room', 'other')),
  resource_type     text CHECK (resource_type IS NULL OR length(resource_type) BETWEEN 1 AND 40),   -- préfixe d'une ressource « autre » (Vélo, Véhicule…)
  building_id       uuid NOT NULL,
  floor_name        text NOT NULL CHECK (length(floor_name) BETWEEN 1 AND 40),
  floor_section     text CHECK (floor_section IS NULL OR length(floor_section) <= 40),
  capacity          integer NOT NULL CHECK (capacity BETWEEN 1 AND 100000),
  user_description  text CHECK (user_description IS NULL OR length(user_description) <= 500), -- montrée seulement pendant la réservation
  description       text CHECK (description IS NULL OR length(description) <= 1000),         -- administrateurs seulement
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, building_id) REFERENCES buildings (org_id, id) ON DELETE RESTRICT,
  CONSTRAINT resources_type_only_other CHECK (resource_type IS NULL OR category = 'other')
);
CREATE INDEX resources_building ON resources (org_id, building_id);

CREATE TABLE resource_feature_links (
  org_id       uuid NOT NULL,
  resource_id  uuid NOT NULL,
  feature_id   uuid NOT NULL,
  PRIMARY KEY (org_id, resource_id, feature_id),
  FOREIGN KEY (org_id, resource_id) REFERENCES resources (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, feature_id) REFERENCES resource_features (org_id, id) ON DELETE CASCADE
);

ALTER TABLE buildings ENABLE ROW LEVEL SECURITY;
ALTER TABLE buildings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON buildings USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
ALTER TABLE resource_features ENABLE ROW LEVEL SECURITY;
ALTER TABLE resource_features FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON resource_features USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
ALTER TABLE resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE resources FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON resources USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
ALTER TABLE resource_feature_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE resource_feature_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON resource_feature_links USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org());
