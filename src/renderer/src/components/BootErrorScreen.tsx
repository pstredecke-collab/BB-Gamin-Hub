import { useEffect, useState } from 'react'
import { AlertTriangle, Globe, RefreshCw } from 'lucide-react'
import { DEFAULT_COMMUNITY_URL } from '@shared/community'
import { api, getErrorMessage } from '@/lib/api'
import { Spinner } from './ui'

/**
 * Shown when the launcher cannot reach its community service.
 * Lets the user (in practice: the admin or someone setting up a PC) correct the service address.
 */
export function BootErrorScreen({ message, onRetry }: { message: string; onRetry: () => void }): React.JSX.Element {
  const [url, setUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void api('system.getCommunityUrl')
      .then((result) => {
        if (active) setUrl(result.url)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  const saveAndRetry = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (saving) return
    setError(null)
    const trimmed = url.trim()
    if (!trimmed) {
      setError('Bitte gib die Adresse des Community-Dienstes ein.')
      return
    }
    setSaving(true)
    try {
      await api('system.setCommunityUrl', { url: trimmed })
      onRetry()
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="splash-screen splash-screen--boot">
      <div className="splash-screen__glow" aria-hidden="true" />
      <div className="splash-screen__error-icon">
        <AlertTriangle size={30} />
      </div>
      <div className="splash-screen__title">Start nicht möglich</div>
      <p className="splash-screen__text">{message}</p>

      <form className="boot-url-form" onSubmit={(event) => void saveAndRetry(event)}>
        <label className="boot-url-form__label" htmlFor="boot-community-url">
          <Globe size={14} /> Adresse des Community-Dienstes
        </label>
        <div className="boot-url-form__row">
          <input
            id="boot-community-url"
            className="input mono"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder={DEFAULT_COMMUNITY_URL}
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            disabled={saving}
          />
          <button type="submit" className="btn btn--primary" disabled={saving}>
            {saving ? <Spinner size={16} /> : <Globe size={16} />} Verbinden
          </button>
        </div>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <span className="boot-url-form__hint">
          Alle PCs der Community müssen dieselbe Adresse verwenden. Frage im Zweifel einen Administrator nach der richtigen Adresse.
        </span>
      </form>

      <button type="button" className="btn btn--ghost" onClick={onRetry} disabled={saving}>
        <RefreshCw size={16} /> Erneut versuchen
      </button>
    </div>
  )
}
