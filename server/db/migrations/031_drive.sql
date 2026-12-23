-- ZALEKO — migration 031 : espace « Fichiers » (dossiers, fichiers, versions, partage, corbeille, quotas). Ajout seul.
--  * drive_items    : l'arborescence. Un fichier ou un dossier appartient à une personne ; parent_id NULL = racine de « Mes fichiers ».
--  * drive_versions : contenu d'un fichier (une ligne par version) ; status 'uploading' = envoi en cours, qui réserve sa place dans le quota.
--  * drive_chunks   : octets, en morceaux de taille fixe. Seul server/utils/drive-storage.ts y accède (remplaçable par un stockage objet).
--  * drive_shares   : accès donné à une personne, à un groupe ou à toute l'organisation ; il vaut pour tout le contenu d'un dossier.
-- Corbeille : seul l'élément supprimé est marqué ; son contenu le suit (voir drive_trashed).

CREATE TABLE drive_items (
  org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id         uuid NOT NULL DEFAULT gen_random_uuid(),
  kind       text NOT NULL CHECK (kind IN ('folder', 'file')),
  parent_id  uuid,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  owner_id   uuid NOT NULL,
  mime       text,
  size       bigint NOT NULL DEFAULT 0 CHECK (size >= 0),
  version_id uuid,                       -- version courante (fichiers)
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  trashed_at timestamptz,
  trashed_by uuid,
  PRIMARY KEY (org_id, id),
  UNIQUE (id),
  CHECK (parent_id IS NULL OR parent_id <> id),
  CHECK ((kind = 'file') = (version_id IS NOT NULL)),
  CHECK ((trashed_at IS NULL) = (trashed_by IS NULL)),
  FOREIGN KEY (org_id, parent_id) REFERENCES drive_items (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, owner_id) REFERENCES memberships (org_id, user_id)
);
-- Un seul élément de ce nom par dossier (ou par racine personnelle), hors corbeille.
CREATE UNIQUE INDEX drive_items_name ON drive_items (org_id, coalesce(parent_id, owner_id), lower(name)) WHERE trashed_at IS NULL;
CREATE INDEX drive_items_parent ON drive_items (parent_id);
CREATE INDEX drive_items_owner ON drive_items (org_id, owner_id);
CREATE INDEX drive_items_trash ON drive_items (org_id, trashed_at) WHERE trashed_at IS NOT NULL;

CREATE TABLE drive_versions (
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  id          uuid NOT NULL DEFAULT gen_random_uuid(),
  item_id     uuid,                      -- NULL tant que l'envoi n'est pas terminé
  n           int NOT NULL DEFAULT 1,
  status      text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready')),
  size        bigint NOT NULL CHECK (size > 0),
  received    bigint NOT NULL DEFAULT 0,
  mime        text NOT NULL DEFAULT 'application/octet-stream',
  target      jsonb,                     -- destination de l'envoi en cours : { parentId, name, mode }
  created_by  uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  UNIQUE (id),
  CHECK (received <= size),
  CHECK ((status = 'ready') = (item_id IS NOT NULL)),
  FOREIGN KEY (org_id, item_id) REFERENCES drive_items (org_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX drive_versions_item ON drive_versions (item_id, n) WHERE item_id IS NOT NULL;
CREATE INDEX drive_versions_user ON drive_versions (org_id, created_by, created_at);

CREATE TABLE drive_chunks (
  org_id     uuid NOT NULL,
  version_id uuid NOT NULL,
  n          int NOT NULL CHECK (n >= 0),
  data       bytea NOT NULL,
  PRIMARY KEY (version_id, n),
  FOREIGN KEY (org_id, version_id) REFERENCES drive_versions (org_id, id) ON DELETE CASCADE
);
-- Fichiers déjà compressés (docx, pdf, images) : inutile de les recompresser, et lecture partielle plus rapide.
ALTER TABLE drive_chunks ALTER COLUMN data SET STORAGE EXTERNAL;

CREATE TABLE drive_shares (
  org_id     uuid NOT NULL,
  id         uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  item_id    uuid NOT NULL,
  user_id    uuid,
  group_id   uuid,
  everyone   boolean NOT NULL DEFAULT false,
  role       text NOT NULL CHECK (role IN ('viewer', 'commenter', 'editor')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(user_id, group_id) + everyone::int = 1),
  FOREIGN KEY (org_id, item_id) REFERENCES drive_items (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES memberships (org_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, group_id) REFERENCES calendar_groups (org_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX drive_shares_user ON drive_shares (item_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX drive_shares_group ON drive_shares (item_id, group_id) WHERE group_id IS NOT NULL;
CREATE UNIQUE INDEX drive_shares_everyone ON drive_shares (item_id) WHERE everyone;
CREATE INDEX drive_shares_of_user ON drive_shares (org_id, user_id);

CREATE TABLE drive_settings (
  org_id             uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  member_quota_bytes bigint CHECK (member_quota_bytes > 0)  -- limite par personne ; NULL = seule la limite de l'organisation compte
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['drive_items', 'drive_versions', 'drive_chunks', 'drive_shares', 'drive_settings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (org_id = app_current_org()) WITH CHECK (org_id = app_current_org())', t);
  END LOOP;
END $$;

-- Droit d'une personne sur un élément : 0 aucun, 1 lecteur, 2 commentateur, 3 éditeur, 4 propriétaire.
-- Le plus élevé parmi l'élément et tous ses dossiers parents. SECURITY INVOKER : la RLS s'applique.
CREATE FUNCTION drive_role(p_item uuid, p_user uuid) RETURNS int LANGUAGE sql STABLE AS $$
  WITH RECURSIVE up AS (
    SELECT i.id, i.parent_id, i.owner_id, 1 AS depth FROM drive_items i WHERE i.id = p_item
    UNION ALL
    SELECT p.id, p.parent_id, p.owner_id, up.depth + 1 FROM drive_items p JOIN up ON p.id = up.parent_id WHERE up.depth < 64
  )
  SELECT coalesce(max(r), 0) FROM (
    SELECT 4 AS r FROM up WHERE up.owner_id = p_user
    UNION ALL
    SELECT CASE s.role WHEN 'editor' THEN 3 WHEN 'commenter' THEN 2 ELSE 1 END
      FROM up JOIN drive_shares s ON s.item_id = up.id
     WHERE s.everyone OR s.user_id = p_user
        OR s.group_id IN (SELECT m.group_id FROM calendar_group_members m WHERE m.user_id = p_user)
  ) x
$$;

-- Vrai si l'élément, ou l'un de ses dossiers parents, est dans la corbeille.
CREATE FUNCTION drive_trashed(p_item uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  WITH RECURSIVE up AS (
    SELECT i.parent_id, i.trashed_at, 1 AS depth FROM drive_items i WHERE i.id = p_item
    UNION ALL
    SELECT p.parent_id, p.trashed_at, up.depth + 1 FROM drive_items p JOIN up ON p.id = up.parent_id WHERE up.depth < 64
  )
  SELECT coalesce(bool_or(up.trashed_at IS NOT NULL), false) FROM up
$$;
