-- ZALEKO — migration 014 : fuseau horaire de chaque compte.
-- Sert aux e-mails (heure de la personne destinataire) et à l'affichage des réunions. Valeur par défaut : fuseau d'origine.
-- Ajout seul, sans réécriture de données : compatible avec la version actuellement en ligne.

ALTER TABLE users
  ADD COLUMN timezone text NOT NULL DEFAULT 'Africa/Douala' CHECK (length(timezone) BETWEEN 3 AND 64);
