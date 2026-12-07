# ZALEKO

Suite collaborative professionnelle (Vue 3 + Vuetify + Vite).

## Démarrage

```sh
pnpm install
pnpm dev
```

## Scripts

- `pnpm dev` : serveur de développement
- `pnpm build` : build de production
- `pnpm typecheck` : vérification TypeScript
- `pnpm lint` : ESLint

## Structure

- `src/@core`, `src/@layouts` : socle UI (thème, layout à navigation verticale)
- `src/layouts` : layouts `default` (navigation) et `blank` (authentification)
- `src/pages` : pages routées (déclarées dans `src/plugins/router/routes.ts`)
- `src/plugins` : router, vuetify, pinia, iconify (chargés automatiquement)
