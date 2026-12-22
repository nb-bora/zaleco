-- Transférer un message : le nouveau message porte la mention « Transféré ».
-- Le drapeau n'est pas chiffré (comme le lien d'une réponse) : il ne révèle rien du contenu.
ALTER TABLE messages ADD COLUMN forwarded boolean NOT NULL DEFAULT false;
