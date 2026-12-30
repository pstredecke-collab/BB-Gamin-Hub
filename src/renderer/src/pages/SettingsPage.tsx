import { useEffect, useState } from 'react'
import {
  Bell,
  BellOff,
  Check,
  Download,
  FileUp,
  Globe,
  HardDrive,
  Info,
  Lock,
  Megaphone,
  Monitor,
  Network,
  Palette,
  RefreshCw,
  Rocket,
  Save,
  ShieldCheck,
  Sparkles,
  Upload
} from 'lucide-react'
import { DEFAULT_COMMUNITY_URL } from '@shared/community'
import type { StartView, ThemeId, UpdateStatus } from '@shared/types'
import { useApp } from '@/context/AppContext'
import { api, getErrorMessage } from '@/lib/api'
import { cn, formatRelative } from '@/lib/format'
import { Badge, Logo, Spinner, Toggle } from '@/components/ui'
import { ConfirmDialog } from '@/components/ConfirmDialog'

const THEMES: Array<{ id: ThemeId; name: string; description: string; colors: [string, string, string] }> = [
  { id: 'crimson', name: 'Berry Crimson', description: 'Beerenrot, Dunkelrot & Violett', colors: ['#fb7185', '#e11d48', '#8b5cf6'] },
  { id: 'violet', name: 'Midnight Violet', description: 'Violett & Magenta', colors: ['#c4b5fd', '#8b5cf6', '#e879f9'] },
  { id: 'ember', name: 'Ember Glow', description: 'Glutorange & Beerenrot', colors: ['#fdba74', '#ea580c', '#f43f5e'] },
  { id: 'aurora', name: 'Aurora Ice', description: 'Cyan & Indigo', colors: ['#67e8f9', '#06b6d4', '#818cf8'] }
]

const START_VIEWS: Array<{ value: StartView; label: string }> = [
  { value: 'dashboard', label: 'Dashboard' },
  { value: 'servers', label: 'Serverbrowser' },
  { value: 'favorites', label: 'Favoriten' },
  { value: 'news', label: 'News & Events' }
]

const REFRESH_OPTIONS = [
  { value: 30, label: 'Alle 30 Sekunden' },
  { value: 60, label: 'Jede Minute' },
  { value: 120, label: 'Alle 2 Minuten' },
  { value: 300, label: 'Alle 5 Minuten' },
  { value: 600, label: 'Alle 10 Minuten' }
]

function updateToneClass(status: UpdateStatus | null): string {
  if (!status) return ''
  if (status.state === 'error') return 'is-error'
  if (status.state === 'unavailable') return 'is-muted'
  if (status.state === 'available' || status.state === 'downloaded') return 'is-success'
  return 'is-info'
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = window.atob(base64)
  const output = new Uint8Array(raw.length)
  for (let index = 0; index < raw.length; index += 1) output[index] = raw.charCodeAt(index)
  return output
}

type PushState = 'checking' | 'unsupported' | 'disabled' | 'enabled' | 'denied'

export function SettingsPage(): React.JSX.Element {
  const {
    session,
    preferences,
    isAdmin,
    bootstrap,
    retryBootstrap,
    updateStatus,
    updatePreferences,
    openDiscord,
    setDiscordUrl,
    exportData,
    importData,
    checkUpdates,
    installUpdate,
    toast
  } = useApp()
  const [discordInput, setDiscordInput] = useState(bootstrap?.discordUrl ?? '')
  const [savingDiscord, setSavingDiscord] = useState(false)
  const [communityInput, setCommunityInput] = useState(bootstrap?.communityUrl ?? '')
  const [savingCommunity, setSavingCommunity] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [confirmImport, setConfirmImport] = useState(false)
  const [importing, setImporting] = useState(false)
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [pushState, setPushState] = useState<PushState>('checking')
  const [pushBusy, setPushBusy] = useState(false)
  const isWebApp = Boolean(bootstrap && !bootstrap.isDesktop)

  useEffect(() => {
    if (!isWebApp) return
    let active = true
    const check = async (): Promise<void> => {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        if (active) setPushState('unsupported')
        return
      }
      try {
        const registration = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 4000))
        ])
        if (!active) return
        if (!registration) {
          setPushState('disabled')
          return
        }
        const subscription = await registration.pushManager.getSubscription()
        if (!active) return
        if (subscription) setPushState('enabled')
        else if (Notification.permission === 'denied') setPushState('denied')
        else setPushState('disabled')
      } catch {
        if (active) setPushState('disabled')
      }
    }
    void check()
    return () => {
      active = false
    }
  }, [isWebApp])

  const enablePush = async (): Promise<void> => {
    if (pushBusy) return
    setPushBusy(true)
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        setPushState('unsupported')
        return
      }
      if (Notification.permission === 'denied') {
        setPushState('denied')
        toast.warning('Benachrichtigungen sind blockiert', 'Erlaube Benachrichtigungen zuerst in den Einstellungen deines Browsers oder Handys.')
        return
      }
      const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
      if (permission !== 'granted') {
        setPushState(permission === 'denied' ? 'denied' : 'disabled')
        toast.warning('Benachrichtigungen nicht erlaubt', 'Ohne Erlaubnis kann die App keine Hinweise anzeigen.')
        return
      }
      const registration = await navigator.serviceWorker.ready
      const { publicKey } = await api('push.getKey')
      if (!publicKey) throw new Error('Der Community-Dienst hat keinen Push-Schlüssel geliefert.')
      let subscription = await registration.pushManager.getSubscription()
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource
        })
      }
      const json = subscription.toJSON()
      const p256dh = json.keys?.p256dh
      const auth = json.keys?.auth
      if (!json.endpoint || !p256dh || !auth) throw new Error('Der Browser hat keine gültigen Push-Daten geliefert.')
      await api('push.subscribe', { endpoint: json.endpoint, keys: { p256dh, auth } })
      setPushState('enabled')
      toast.success('Benachrichtigungen aktiv', 'Du bekommst jetzt Hinweise auf diesem Gerät – auch wenn die App geschlossen ist.')
    } catch (error) {
      toast.error('Benachrichtigungen nicht aktiviert', getErrorMessage(error))
    } finally {
      setPushBusy(false)
    }
  }

  const disablePush = async (): Promise<void> => {
    if (pushBusy) return
    setPushBusy(true)
    try {
      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.getSubscription()
      if (subscription) {
        try {
          await api('push.unsubscribe', { endpoint: subscription.endpoint })
        } catch {
          // Remove the local subscription even if the service is unreachable.
        }
        await subscription.unsubscribe()
      }
      setPushState('disabled')
      toast.success('Benachrichtigungen deaktiviert', 'Dieses Gerät bekommt keine Push-Hinweise mehr.')
    } catch (error) {
      toast.error('Benachrichtigungen nicht deaktiviert', getErrorMessage(error))
    } finally {
      setPushBusy(false)
    }
  }

  useEffect(() => {
    setDiscordInput(bootstrap?.discordUrl ?? '')
  }, [bootstrap?.discordUrl])

  useEffect(() => {
    setCommunityInput(bootstrap?.communityUrl ?? '')
  }, [bootstrap?.communityUrl])

  if (!session) return <></>

  const autostartSupported = Boolean(bootstrap?.autostartSupported)
  const updateConfigured = Boolean(bootstrap?.updateConfigured)
  const refreshOptions = REFRESH_OPTIONS.some((option) => option.value === preferences.refreshIntervalSec)
    ? REFRESH_OPTIONS
    : [...REFRESH_OPTIONS, { value: preferences.refreshIntervalSec, label: `Alle ${preferences.refreshIntervalSec} Sekunden` }].sort(
        (a, b) => a.value - b.value
      )

  const saveDiscord = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (savingDiscord) return
    setSavingDiscord(true)
    try {
      const saved = await api('settings.updateGlobal', { discordUrl: discordInput.trim() })
      setDiscordUrl(saved.discordUrl)
      setDiscordInput(saved.discordUrl)
      toast.success('Discord-Verknüpfung gespeichert', saved.discordUrl ? 'Mitglieder können jetzt direkt beitreten.' : 'Die Verknüpfung wurde entfernt.')
    } catch (error) {
      toast.error('Discord-Verknüpfung nicht gespeichert', getErrorMessage(error))
    } finally {
      setSavingDiscord(false)
    }
  }

  const saveCommunity = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (savingCommunity) return
    const trimmed = communityInput.trim()
    if (!trimmed) {
      toast.error('Community-Adresse fehlt', 'Bitte gib die Adresse des Community-Dienstes ein.')
      return
    }
    if (trimmed === (bootstrap?.communityUrl ?? '')) return
    setSavingCommunity(true)
    try {
      const saved = await api('system.setCommunityUrl', { url: trimmed })
      setCommunityInput(saved.url)
      toast.success('Community-Dienst geändert', 'Die Adresse wurde gespeichert. Bitte melde dich neu an.')
      retryBootstrap()
    } catch (error) {
      toast.error('Community-Adresse nicht gespeichert', getErrorMessage(error))
    } finally {
      setSavingCommunity(false)
    }
  }

  const handleExport = async (): Promise<void> => {
    if (exporting) return
    setExporting(true)
    const result = await exportData()
    setExporting(false)
    if (result && !result.canceled) {
      // exportData already shows a toast with the summary.
    }
  }

  const handleImport = async (): Promise<void> => {
    if (importing) return
    setImporting(true)
    await importData()
    setImporting(false)
    setConfirmImport(false)
  }

  const handleCheckUpdates = async (): Promise<void> => {
    if (checkingUpdates) return
    setCheckingUpdates(true)
    await checkUpdates()
    setCheckingUpdates(false)
  }

  const updateBusy = checkingUpdates || updateStatus?.state === 'checking' || updateStatus?.state === 'downloading'

  return (
    <div className="settings-page">
      <section className="panel settings-section">
        <div className="panel-head">
          <div>
            <span className="eyebrow">Designoptionen</span>
            <h3>
              <Palette size={19} /> Darstellung
            </h3>
          </div>
          <span className="panel-head__note">Wird sofort übernommen</span>
        </div>
        <div className="theme-grid" role="radiogroup" aria-label="Farbschema">
          {THEMES.map((theme) => (
            <button
              key={theme.id}
              type="button"
              role="radio"
              aria-checked={preferences.theme === theme.id}
              className={cn('theme-card', preferences.theme === theme.id && 'is-active')}
              onClick={() => void updatePreferences({ theme: theme.id })}
            >
              <span className="theme-card__swatches">
                {theme.colors.map((color) => (
                  <span key={color} style={{ background: color }} />
                ))}
              </span>
              <span className="theme-card__text">
                <strong>{theme.name}</strong>
                <small>{theme.description}</small>
              </span>
              {preferences.theme === theme.id && (
                <span className="theme-card__check">
                  <Check size={14} />
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="setting-rows">
          <div className="setting-row">
            <div className="setting-row__text">
              <strong>Dezente Leuchteffekte</strong>
              <span>Akzentglühen auf Karten, Buttons und im Hintergrund anzeigen.</span>
            </div>
            <Toggle
              checked={preferences.glowEffects}
              onChange={(next) => void updatePreferences({ glowEffects: next })}
              label="Leuchteffekte"
            />
          </div>
          <div className="setting-row">
            <div className="setting-row__text">
              <strong>Animationen & Übergänge</strong>
              <span>Sanfte Einblendungen, Hover-Effekte und Seitenwechsel. Ausschalten reduziert Bewegung.</span>
            </div>
            <Toggle
              checked={preferences.animations}
              onChange={(next) => void updatePreferences({ animations: next })}
              label="Animationen"
            />
          </div>
        </div>
      </section>

      <section className="panel settings-section">
        <div className="panel-head">
          <div>
            <span className="eyebrow">Launcher</span>
            <h3>
              <Monitor size={19} /> Verhalten & Start
            </h3>
          </div>
          {!autostartSupported && (
            <span className="panel-head__note">
              <Info size={13} /> Autostart nur in der installierten Windows-App
            </span>
          )}
        </div>
        <div className="setting-rows">
          <div className="setting-row">
            <div className="setting-row__text">
              <strong>Beim Schließen in den System-Tray minimieren</strong>
              <span>Der Launcher bleibt im Hintergrund aktiv. Über das Symbol in der Taskleiste öffnest du ihn wieder.</span>
            </div>
            <Toggle
              checked={preferences.minimizeToTray}
              onChange={(next) => void updatePreferences({ minimizeToTray: next })}
              label="Minimieren in den System-Tray"
            />
          </div>
          <div className="setting-row">
            <div className="setting-row__text">
              <strong>Mit Windows starten (Autostart)</strong>
              <span>
                {autostartSupported
                  ? 'Startet den Launcher automatisch bei der Windows-Anmeldung.'
                  : 'Wird in der installierten Windows-Version aktiv. In der Web-App und in der Vorschau ist Autostart deaktiviert.'}
              </span>
            </div>
            <Toggle
              checked={preferences.autostart}
              onChange={(next) => void updatePreferences({ autostart: next })}
              disabled={!autostartSupported}
              label="Autostart"
            />
          </div>
          <div className="setting-row">
            <div className="setting-row__text">
              <strong>Beim Autostart minimiert starten</strong>
              <span>Der Launcher startet dann direkt in den System-Tray, ohne Fenster zu öffnen.</span>
            </div>
            <Toggle
              checked={preferences.startMinimized}
              onChange={(next) => void updatePreferences({ startMinimized: next })}
              disabled={!autostartSupported || !preferences.autostart}
              label="Minimiert starten"
            />
          </div>
          <div className="setting-row">
            <div className="setting-row__text">
              <strong>Startseite nach der Anmeldung</strong>
              <span>Diese Seite öffnet sich direkt nach dem Login.</span>
            </div>
            <select
              className="input input--compact"
              value={preferences.startView}
              onChange={(event) => void updatePreferences({ startView: event.target.value as StartView })}
              aria-label="Startseite nach der Anmeldung"
            >
              {START_VIEWS.map((view) => (
                <option key={view.value} value={view.value}>
                  {view.label}
                </option>
              ))}
            </select>
          </div>
          <div className="setting-row">
            <div className="setting-row__text">
              <strong>Automatische Statusabfrage</strong>
              <span>Intervall für alle aktiven Server. Der Status wird im Hintergrund aktualisiert und live in die Oberfläche geschoben.</span>
            </div>
            <select
              className="input input--compact"
              value={preferences.refreshIntervalSec}
              onChange={(event) => void updatePreferences({ refreshIntervalSec: Number(event.target.value) })}
              aria-label="Intervall der Statusabfrage"
            >
              {refreshOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      <div className="settings-two-col">
        <section className="panel settings-section">
          <div className="panel-head">
            <div>
              <span className="eyebrow">Community</span>
              <h3>
                <Megaphone size={19} /> Discord-Verknüpfung
              </h3>
            </div>
          </div>
          <p className="settings-text">
            Hinterlege die offizielle Discord-Einladung der Beerenbande. Der Link erscheint dann in der Seitenleiste und hier für alle
            Mitglieder.
          </p>
          {isAdmin ? (
            <form className="form" onSubmit={(event) => void saveDiscord(event)}>
              <label className="field">
                <span className="field__label">
                  <Globe size={14} /> Discord-Einladungslink
                </span>
                <div className="input-icon">
                  <Globe size={16} />
                  <input
                    className="input"
                    value={discordInput}
                    onChange={(event) => setDiscordInput(event.target.value)}
                    placeholder="https://discord.gg/beerenbande"
                    spellCheck={false}
                    disabled={savingDiscord}
                  />
                </div>
                <span className="field__hint">Erlaubt sind https://discord.gg/… und https://discord.com/invite/… – leer lassen entfernt den Link.</span>
              </label>
              <div className="form-actions form-actions--left">
                <button type="submit" className="btn btn--primary" disabled={savingDiscord || discordInput.trim() === (bootstrap?.discordUrl ?? '')}>
                  {savingDiscord ? <Spinner size={15} /> : <Save size={15} />} Verknüpfung speichern
                </button>
              </div>
            </form>
          ) : (
            <div className="discord-current">
              {bootstrap?.discordUrl ? (
                <Badge tone="violet" dot>
                  Discord-Einladung hinterlegt
                </Badge>
              ) : (
                <Badge tone="muted">Noch keine Einladung hinterlegt</Badge>
              )}
              <span className="field__hint">Nur Administratoren können die Discord-Verknüpfung ändern.</span>
            </div>
          )}
          <div className="discord-open-row">
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void openDiscord()}
              disabled={!bootstrap?.discordUrl}
              title={bootstrap?.discordUrl ? 'Discord-Einladung im Browser öffnen' : 'Noch keine Discord-Einladung hinterlegt'}
            >
              <Megaphone size={16} /> Discord öffnen
            </button>
            {bootstrap?.discordUrl && <code className="discord-url">{bootstrap.discordUrl}</code>}
          </div>
        </section>

        <section className="panel settings-section">
          <div className="panel-head">
            <div>
              <span className="eyebrow">Sicherung</span>
              <h3>
                <HardDrive size={19} /> Datenexport & Import
              </h3>
            </div>
          </div>
          <div className="data-actions">
            <div className="data-action">
              <div className="data-action__icon">
                <Download size={18} />
              </div>
              <div className="data-action__text">
                <strong>Daten exportieren</strong>
                <span>
                  {isAdmin
                    ? 'Sichert Server, Spielkonfigurationen, News, Events, Ankündigungen und Einstellungen als JSON. Benutzerkonten und Passwörter sind nicht enthalten.'
                    : 'Exportiert dein Profil, deine Favoriten, letzte Verbindungen und Einstellungen als JSON.'}
                </span>
              </div>
              <button type="button" className="btn btn--ghost" onClick={() => void handleExport()} disabled={exporting}>
                {exporting ? <Spinner size={15} /> : <Download size={15} />} Exportieren
              </button>
            </div>
            <div className="data-action">
              <div className="data-action__icon">
                {isAdmin ? <Upload size={18} /> : <Lock size={18} />}
              </div>
              <div className="data-action__text">
                <strong>Daten importieren</strong>
                <span>
                  {isAdmin
                    ? 'Führt ein vollständiges BEERENBANDE-Backup mit den vorhandenen Daten zusammen. Doppelte Server und Beiträge werden übersprungen, Benutzerkonten bleiben unverändert.'
                    : 'Der Import von Community-Backups ist Administratoren vorbehalten.'}
                </span>
              </div>
              <button type="button" className="btn btn--ghost" onClick={() => setConfirmImport(true)} disabled={!isAdmin}>
                <FileUp size={15} /> Importieren
              </button>
            </div>
          </div>
        </section>
      </div>

      <section className="panel settings-section">
        <div className="panel-head">
          <div>
            <span className="eyebrow">Vernetzung</span>
            <h3>
              <Network size={19} /> Community-Dienst
            </h3>
          </div>
          <Badge tone="success" dot>
            Verbunden
          </Badge>
        </div>
        <p className="settings-text">
          Alle PCs und Handys der Beerenbande verbinden sich mit demselben Community-Dienst. Konten, Chat, Vorschläge, Mitglieder-Server, News,
          Wartung, wer online ist und was gerade gespielt wird, kommen live von dort. Der Launcher speichert lokal nur
          gerätespezifische Dinge wie Startpfade und Fenstereinstellungen.
        </p>
        {isAdmin && !isWebApp ? (
          <form className="form" onSubmit={(event) => void saveCommunity(event)}>
            <label className="field">
              <span className="field__label">
                <Globe size={14} /> Adresse des Community-Dienstes
              </span>
              <div className="input-icon">
                <Globe size={16} />
                <input
                  className="input mono"
                  value={communityInput}
                  onChange={(event) => setCommunityInput(event.target.value)}
                  placeholder={DEFAULT_COMMUNITY_URL}
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  disabled={savingCommunity}
                />
              </div>
              <span className="field__hint">
                Nur Administratoren können die Adresse ändern. Ein Wechsel speichert ein neues Geräte-Schlüsselpaar und meldet alle
                Sitzungen auf diesem PC ab – danach ist eine neue Anmeldung nötig.
              </span>
            </label>
            <div className="form-actions form-actions--left">
              <button
                type="submit"
                className="btn btn--primary"
                disabled={savingCommunity || !communityInput.trim() || communityInput.trim() === (bootstrap?.communityUrl ?? '')}
              >
                {savingCommunity ? <Spinner size={15} /> : <Save size={15} />} Adresse speichern
              </button>
            </div>
          </form>
        ) : (
          <div className="discord-current">
            <Badge tone="info" dot>
              {bootstrap?.communityUrl ?? 'Keine Adresse hinterlegt'}
            </Badge>
            <span className="field__hint">
              {isWebApp
                ? 'In der Web-App ist die Adresse des Community-Dienstes fest vorgegeben.'
                : 'Nur Administratoren können die Adresse des Community-Dienstes ändern.'}
            </span>
          </div>
        )}
      </section>

      {isWebApp && (
        <section className="panel settings-section">
          <div className="panel-head">
            <div>
              <span className="eyebrow">Handy & Browser</span>
              <h3>
                <Bell size={19} /> Benachrichtigungen
              </h3>
            </div>
            <Badge tone={pushState === 'enabled' ? 'success' : pushState === 'denied' ? 'danger' : 'default'} dot>
              {pushState === 'enabled'
                ? 'Aktiv'
                : pushState === 'denied'
                  ? 'Blockiert'
                  : pushState === 'unsupported'
                    ? 'Nicht unterstützt'
                    : pushState === 'checking'
                      ? 'Wird geprüft …'
                      : 'Aus'}
            </Badge>
          </div>
          <p className="settings-text">
            Wenn dir jemand im Community-Chat oder privat schreibt oder ein Administrator über deinen Server entscheidet, erscheint eine
            Benachrichtigung auf diesem Gerät – auch wenn die App gerade geschlossen ist. Benachrichtigungen lassen sich jederzeit wieder
            abschalten.
          </p>
          {pushState === 'unsupported' ? (
            <div className="update-status is-muted">
              <Info size={17} />
              <div>
                <strong>Dieser Browser unterstützt keine Push-Benachrichtigungen</strong>
                <span>Öffne die Web-App in einem aktuellen Browser oder installiere sie auf dem Handy.</span>
              </div>
            </div>
          ) : pushState === 'denied' ? (
            <div className="update-status is-error">
              <Info size={17} />
              <div>
                <strong>Benachrichtigungen sind blockiert</strong>
                <span>Erlaube Benachrichtigungen für diese Seite in den Browser- oder Handy-Einstellungen und lade die App danach neu.</span>
              </div>
            </div>
          ) : (
            <div className="push-toggle-row">
              <div>
                <strong>Benachrichtigungen auf diesem Gerät</strong>
                <span>
                  {pushState === 'enabled'
                    ? 'Dieses Gerät ist angemeldet und bekommt Hinweise bei neuen Nachrichten.'
                    : 'Aktiviere Hinweise für Chat, private Nachrichten und Server-Prüfungen.'}
                </span>
              </div>
              <button
                type="button"
                className={pushState === 'enabled' ? 'btn btn--ghost' : 'btn btn--primary'}
                onClick={() => void (pushState === 'enabled' ? disablePush() : enablePush())}
                disabled={pushBusy || pushState === 'checking'}
              >
                {pushBusy ? <Spinner size={15} /> : pushState === 'enabled' ? <BellOff size={15} /> : <Bell size={15} />}
                {pushState === 'enabled' ? 'Deaktivieren' : 'Aktivieren'}
              </button>
            </div>
          )}
          <span className="field__hint">
            Auf dem iPhone/iPad funktionieren Benachrichtigungen nur in der zum Home-Bildschirm hinzugefügten App (iOS 16.4 oder neuer) und
            müssen dort einmal erlaubt werden. Auf Android und am PC genügt dieser Schalter.
          </span>
        </section>
      )}

      <section className="panel settings-section">
        <div className="panel-head">
          <div>
            <span className="eyebrow">Aktualisierung</span>
            <h3>
              <Rocket size={19} /> Updates & Version
            </h3>
          </div>
          <Badge tone="default">Version {bootstrap?.version ?? '1.0.0'}</Badge>
        </div>
        <div className="update-layout">
          <div className="update-info">
            <div className="update-meta">
              <div>
                <span>Launcher-Version</span>
                <strong>{bootstrap?.version ?? '1.0.0'}</strong>
              </div>
              <div>
                <span>Plattform</span>
                <strong>{bootstrap?.platform ?? '–'}</strong>
              </div>
              <div>
                <span>Build</span>
                <strong>{bootstrap?.isPackaged ? 'Installierte App' : isWebApp ? 'Web-App' : 'Entwicklungsmodus / Vorschau'}</strong>
              </div>
            </div>
            <p className="settings-text">
              {isWebApp
                ? 'Die Web-App wird zentral über den Community-Dienst geladen und ist damit immer auf dem neuesten Stand. Automatische Updates und Spielstarts gibt es nur in der Windows-App.'
                : 'Die installierte Windows-App prüft beim Start und danach stündlich auf neue Versionen, lädt sie automatisch herunter und installiert sie beim nächsten Beenden. Über „Jetzt installieren“ startet der Launcher sofort neu.'}
            </p>
            {isWebApp && (
              <div className="update-status is-muted">
                <Info size={17} />
                <div>
                  <strong>Immer aktuell</strong>
                  <span>Beim Öffnen der Web-App wird die aktuelle Version geladen. Ist eine neue Version verfügbar, erscheint oben ein Hinweis zum Aktualisieren.</span>
                </div>
              </div>
            )}
            {!isWebApp && !updateConfigured && !updateStatus && (
              <div className="update-status is-muted">
                <Info size={17} />
                <div>
                  <strong>Update-Kanal nicht konfiguriert</strong>
                  <span>Für diese Installation ist keine Update-Quelle hinterlegt. Bitte installiere den aktuellen Installer erneut.</span>
                </div>
              </div>
            )}
            {updateStatus && (
              <div className={cn('update-status', updateToneClass(updateStatus))}>
                {updateStatus.state === 'checking' || updateStatus.state === 'downloading' ? <Spinner size={17} /> : <Info size={17} />}
                <div>
                  <strong>
                    {updateStatus.state === 'available'
                      ? `Update ${updateStatus.version ?? ''} verfügbar`
                      : updateStatus.state === 'downloaded'
                        ? `Update ${updateStatus.version ?? ''} bereit`
                        : updateStatus.state === 'not-available'
                          ? 'Alles aktuell'
                          : updateStatus.state === 'error'
                            ? 'Update-Fehler'
                            : updateStatus.state === 'downloading'
                              ? `Update wird geladen${updateStatus.progress !== undefined ? ` (${updateStatus.progress} %)` : ''}`
                              : 'Update-Status'}
                  </strong>
                  <span>{updateStatus.message}</span>
                  {updateStatus.state === 'downloading' && (
                    <div className="update-progress">
                      <span style={{ width: `${updateStatus.progress ?? 0}%` }} />
                    </div>
                  )}
                  {updateStatus.releaseNotes && updateStatus.state === 'available' && (
                    <p className="update-notes">{updateStatus.releaseNotes}</p>
                  )}
                </div>
              </div>
            )}
          </div>
          {!isWebApp && (
            <div className="update-actions">
              <button type="button" className="btn btn--ghost" onClick={() => void handleCheckUpdates()} disabled={updateBusy}>
                <RefreshCw size={15} className={updateBusy ? 'spin' : undefined} /> Nach Updates suchen
              </button>
              {updateStatus?.state === 'downloaded' && (
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => void installUpdate()}
                  title="Update installieren und Launcher neu starten"
                >
                  <Sparkles size={16} /> Jetzt installieren & neu starten
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      <section className="about-panel panel">
        <Logo size={52} />
        <div className="about-panel__text">
          <strong>BEERENBANDE GAMING HUB</strong>
          <span>Fünf Spiele. Ein Zuhause. · Version {bootstrap?.version ?? '1.0.0'} · © 2026 BEERENBANDE</span>
        </div>
        <div className="about-panel__badges">
          <Badge tone="success" dot>
            <ShieldCheck size={12} /> Gemeinsame Community-Daten
          </Badge>
          <Badge tone="violet">
            <Sparkles size={12} /> Made for the Community
          </Badge>
        </div>
      </section>

      <ConfirmDialog
        open={confirmImport}
        title="Backup importieren?"
        text="Die ausgewählte JSON-Datei wird mit den vorhandenen Daten zusammengeführt. Server, Beiträge und Ankündigungen werden nur ergänzt, wenn sie nicht bereits existieren. Spielkonfigurationen, Ankündigungen und die Discord-Verknüpfung werden aus dem Backup übernommen. Benutzerkonten und Passwörter bleiben unverändert."
        confirmLabel="Datei auswählen & importieren"
        loading={importing}
        onCancel={() => {
          if (!importing) setConfirmImport(false)
        }}
        onConfirm={() => void handleImport()}
      />
    </div>
  )
}
