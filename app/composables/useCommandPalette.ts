// Palette de commandes (Ctrl/⌘ K) : état partagé, pour l'ouvrir depuis n'importe quel composant.
export function useCommandPalette() {
  const open = useState<boolean>('zk-palette-open', () => false)
  return { open, show: () => { open.value = true }, hide: () => { open.value = false } }
}
