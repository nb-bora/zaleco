/** État réseau du navigateur (indicatif : « en ligne » ne garantit pas que le serveur répond). */
export function useOnline() {
  const online = useState('zk-online', () => (import.meta.client ? navigator.onLine : true))
  if (import.meta.client) {
    onMounted(() => {
      const up = () => (online.value = true)
      const down = () => (online.value = false)
      window.addEventListener('online', up)
      window.addEventListener('offline', down)
      onBeforeUnmount(() => {
        window.removeEventListener('online', up)
        window.removeEventListener('offline', down)
      })
    })
  }
  return online
}

/** Exécute fn toutes les `ms` tant que l'onglet est visible ; relance immédiate au retour de visibilité. */
export function usePolling(fn: () => Promise<unknown> | unknown, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const tick = async () => {
    if (stopped) return
    if (document.visibilityState === 'visible') {
      try { await fn() } catch { /* l'appelant gère l'état d'erreur */ }
    }
    if (!stopped) timer = setTimeout(tick, ms)
  }
  const onVisible = () => {
    if (document.visibilityState === 'visible') {
      clearTimeout(timer)
      tick()
    }
  }
  onMounted(() => {
    timer = setTimeout(tick, ms)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
  })
  onBeforeUnmount(() => {
    stopped = true
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('online', onVisible)
  })
}
