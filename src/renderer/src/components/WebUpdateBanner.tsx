import { useEffect, useState } from 'react'
import { RefreshCw, Rocket, X } from 'lucide-react'

const BUILD_ID = typeof __WEB_BUILD_ID__ === 'string' ? __WEB_BUILD_ID__ : null
const CHECK_INTERVAL_MS = 60_000

/**
 * Update banner for the installable web app. When a new build is deployed,
 * /version.json changes; the banner offers a reload so the open app switches
 * to the new version. The Windows app uses its own auto-updater instead.
 */
export function WebUpdateBanner(): React.JSX.Element | null {
  const [available, setAvailable] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [reloading, setReloading] = useState(false)

  useEffect(() => {
    if (!BUILD_ID) return
    let active = true
    const check = async (): Promise<void> => {
      try {
        const response = await fetch('/version.json', { cache: 'no-store' })
        if (!response.ok) return
        const data = (await response.json()) as { buildId?: unknown }
        if (active && typeof data.buildId === 'string' && data.buildId !== BUILD_ID) {
          setAvailable(true)
        }
      } catch {
        // Offline or preview without version.json: check again later.
      }
    }
    void check()
    const timer = window.setInterval(() => void check(), CHECK_INTERVAL_MS)
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') void check()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [])

  if (!BUILD_ID || !available || dismissed) return null

  const reload = (): void => {
    setReloading(true)
    window.location.reload()
  }

  return (
    <div className="web-update-banner" role="status">
      <span className="web-update-banner__icon">
        <Rocket size={16} />
      </span>
      <div className="web-update-banner__text">
        <strong>Neue Version verfügbar</strong>
        <span>Lade die App neu, um die neuesten Änderungen zu nutzen.</span>
      </div>
      <button type="button" className="btn btn--primary btn--small" onClick={reload} disabled={reloading}>
        <RefreshCw size={14} className={reloading ? 'spin' : undefined} /> Jetzt aktualisieren
      </button>
      <button
        type="button"
        className="web-update-banner__close"
        onClick={() => setDismissed(true)}
        aria-label="Hinweis ausblenden"
      >
        <X size={15} />
      </button>
    </div>
  )
}
