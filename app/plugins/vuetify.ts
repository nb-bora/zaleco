import 'vuetify/styles'
import { createVuetify, type ThemeDefinition } from 'vuetify'
import { aliases, mdi } from 'vuetify/iconsets/mdi-svg'
import { fr } from 'vuetify/locale'

// Thème clair : sable chaud, encre profonde, vert forêt.
const zalekoLight: ThemeDefinition = {
  dark: false,
  colors: {
    'background': '#F7F5F0',
    'surface': '#FFFFFF',
    'surface-bright': '#FFFFFF',
    'surface-light': '#F1EEE7',
    'surface-variant': '#E9E5DC',
    'on-surface-variant': '#3B4150',
    'primary': '#0B6E4F',
    'primary-darken-1': '#08573F',
    'secondary': '#E8A33D',
    'secondary-darken-1': '#C9861F',
    'accent': '#C4532B',
    'error': '#C2362B',
    'warning': '#C98A14',
    'info': '#2A6FB0',
    'success': '#1E8A5A',
    'on-background': '#14181F',
    'on-surface': '#14181F',
    'bubble-mine': '#0B6E4F',
    'on-bubble-mine': '#FFFFFF',
    'bubble-other': '#FFFFFF',
    'on-bubble-other': '#14181F',
  },
  variables: {
    'border-color': '#14181F',
    'border-opacity': 0.1,
    'medium-emphasis-opacity': 0.64,
    'hover-opacity': 0.05,
  },
}

// Thème sombre : nuit bleutée, vert lumineux pour garder le contraste (WCAG AA).
const zalekoDark: ThemeDefinition = {
  dark: true,
  colors: {
    'background': '#0E1116',
    'surface': '#161B22',
    'surface-bright': '#1D232C',
    'surface-light': '#1D232C',
    'surface-variant': '#262D37',
    'on-surface-variant': '#C9D1D9',
    'primary': '#3DBE8B',
    'primary-darken-1': '#2FA676',
    'secondary': '#F0B456',
    'secondary-darken-1': '#E8A33D',
    'accent': '#E0754F',
    'error': '#F0675C',
    'warning': '#E5B04A',
    'info': '#62A5E8',
    'success': '#46C48E',
    'on-background': '#E6EDF3',
    'on-surface': '#E6EDF3',
    'on-primary': '#06281C',
    'bubble-mine': '#1F6F52',
    'on-bubble-mine': '#F1FBF6',
    'bubble-other': '#1D232C',
    'on-bubble-other': '#E6EDF3',
  },
  variables: {
    'border-color': '#E6EDF3',
    'border-opacity': 0.1,
    'medium-emphasis-opacity': 0.68,
    'hover-opacity': 0.06,
  },
}

export default defineNuxtPlugin((nuxtApp) => {
  const saved = import.meta.client ? localStorage.getItem('zk-theme') : null
  const prefersDark = import.meta.client && window.matchMedia?.('(prefers-color-scheme: dark)').matches
  const vuetify = createVuetify({
    locale: { locale: 'fr', messages: { fr } },
    icons: { defaultSet: 'mdi', aliases, sets: { mdi } },
    theme: {
      defaultTheme: saved === 'zalekoDark' || saved === 'zalekoLight' ? saved : prefersDark ? 'zalekoDark' : 'zalekoLight',
      themes: { zalekoLight, zalekoDark },
    },
    defaults: {
      VBtn: { rounded: 'lg', variant: 'flat' },
      VTextField: { variant: 'outlined', density: 'comfortable', color: 'primary', hideDetails: 'auto' },
      VTextarea: { variant: 'outlined', density: 'comfortable', color: 'primary', hideDetails: 'auto' },
      VSelect: { variant: 'outlined', density: 'comfortable', color: 'primary', hideDetails: 'auto' },
      VAutocomplete: { variant: 'outlined', density: 'comfortable', color: 'primary', hideDetails: 'auto' },
      VCard: { rounded: 'xl', elevation: 0, border: true },
      VDialog: { maxWidth: 520 },
      VChip: { rounded: 'lg' },
      VTooltip: { location: 'bottom', openDelay: 350 },
      VList: { density: 'comfortable' },
      VAlert: { rounded: 'lg', variant: 'tonal' },
      VMenu: { offset: 8 },
    },
    display: { mobileBreakpoint: 'md' },
  })
  nuxtApp.vueApp.use(vuetify)
})
