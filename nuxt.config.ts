import vuetify, { transformAssetUrls } from 'vite-plugin-vuetify'

// ZALEKO : interface (Vue 3 + Vuetify) et API Node (Nitro, dossier server/) dans un seul projet.
// Sur Vercel, Nitro détecte automatiquement la cible : un seul déploiement.
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',

  // Application authentifiée : rendu côté navigateur (SPA). L'API reste côté serveur.
  ssr: false,

  app: {
    head: {
      htmlAttrs: { lang: 'fr' },
      title: 'ZALEKO',
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
        { name: 'theme-color', content: '#0B6E4F' },
        { name: 'description', content: 'ZALEKO — communiquer, collaborer, avancer ensemble.' },
      ],
      link: [{ rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    },
  },

  css: [
    '@fontsource-variable/inter',
    '@fontsource-variable/sora',
    '~/assets/styles/main.scss',
  ],

  build: { transpile: ['vuetify'] },

  vite: {
    // configFile est relatif au dossier source (app/).
    plugins: [vuetify({ autoImport: true, styles: { configFile: 'assets/styles/vuetify-settings.scss' } })],
    vue: { template: { transformAssetUrls } },
  },

  runtimeConfig: {
    // Fournie par la variable d'environnement NUXT_DATABASE_URL (jamais dans le code).
    databaseUrl: '',
    // NUXT_PUBLIC_ORIGIN : origine autorisée pour les requêtes modifiantes (vide = hôte de la requête).
    public: {
      origin: '',
      // NUXT_PUBLIC_APP_URL : adresse publique utilisée dans les liens des e-mails.
      appUrl: '',
      // NUXT_PUBLIC_LIVEKIT_URL : adresse WebSocket du serveur média (ws://… en local, wss://… en production).
      livekitUrl: '',
      // NUXT_PUBLIC_OFFICE_URL : adresse du serveur ONLYOFFICE vue par les navigateurs. Vide = modification en ligne désactivée.
      officeUrl: '',
    },
    // NUXT_SMTP_URL (ex. smtp://localhost:1025 avec Mailpit, smtps://user:pass@hôte:465 en production)
    smtpUrl: '',
    // NUXT_SMTP_CAPTURE_URL : Mailpit local, destiné aux adresses de test (voir server/utils/mail.ts).
    smtpCaptureUrl: '',
    // NUXT_MAIL_REPLY_TO : adresse de réponse (facultative).
    mailReplyTo: '',
    // NUXT_MAIL_FROM : expéditeur affiché.
    mailFrom: 'ZALEKO <no-reply@zaleko.local>',
    // NUXT_PWNED_CHECK=false désactive le contrôle des fuites (HIBP) ; NUXT_REGISTER_PER_HOUR : inscriptions / IP / heure.
    // Serveur média LiveKit (hors Vercel : il garde des connexions permanentes). Clés : NUXT_LIVEKIT_API_KEY / _SECRET.
    livekitUrl: '',
    livekitApiKey: '',
    livekitApiSecret: '',
    // NUXT_LOGIN_OTP=false : coupe le code de connexion par e-mail (secours si le fournisseur d'e-mails est en panne). Activé par défaut.
    loginOtp: true,
    // Invitations : NUXT_INVITE_TTL_HOURS (validité du lien, 7 jours par défaut), NUXT_INVITE_DNS_CHECK=false (hors ligne),
    // NUXT_BLOCKED_EMAIL_DOMAINS (domaines jetables supplémentaires, séparés par des virgules).
    inviteTtlHours: 168,
    inviteDnsCheck: true,
    blockedEmailDomains: '',
    // Rappels de réunion : secret du cron (Authorization: Bearer …) pour /api/cron/meeting-reminders.
    cronSecret: '',
    // Espace « Fichiers » : NUXT_DRIVE_ORG_QUOTA_MB, place par organisation (stockée dans PostgreSQL : à régler selon l'offre d'hébergement).
    driveOrgQuotaMb: 250,
    // Serveur ONLYOFFICE : secret partagé (NUXT_OFFICE_JWT_SECRET) et, si les serveurs ne se voient pas à leurs adresses publiques,
    // adresse d'ONLYOFFICE vue par ZALEKO (NUXT_OFFICE_INTERNAL_URL) et de ZALEKO vue par ONLYOFFICE (NUXT_OFFICE_CALLBACK_URL).
    officeJwtSecret: '',
    officeInternalUrl: '',
    officeCallbackUrl: '',
    pwnedCheck: true,
    registerPerHour: 10,
  },

  // En-têtes de sécurité (anti-clickjacking, pas de sniffing MIME, référent minimal, HTTPS strict).
  routeRules: {
    '/**': {
      headers: {
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'Permissions-Policy': 'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=()',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      },
    },
    '/api/**': { headers: { 'Cache-Control': 'no-store' } },
  },

  typescript: { strict: true },

  devtools: { enabled: false },
})
