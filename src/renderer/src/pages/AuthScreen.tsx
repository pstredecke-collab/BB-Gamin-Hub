import { useState } from 'react'
import {
  ArrowRight,
  Eye,
  EyeOff,
  LockKeyhole,
  Radio,
  ShieldCheck,
  Sparkles,
  UserRound,
  Zap
} from 'lucide-react'
import { useApp } from '@/context/AppContext'
import { GAME_ART } from '@/lib/gameVisuals'
import { GAME_ORDER, GAME_META } from '@shared/games'
import { getErrorMessage } from '@/lib/api'
import { Logo, Spinner } from '@/components/ui'
import { MaintenanceBanner } from '@/components/MaintenanceBanner'

type AuthMode = 'setup' | 'login' | 'register'

export function AuthScreen(): React.JSX.Element {
  const { bootstrap, setupAdmin, login, register } = useApp()
  const hasUsers = Boolean(bootstrap?.hasUsers)
  const [mode, setMode] = useState<AuthMode>(hasUsers ? 'login' : 'setup')
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [passwordRepeat, setPasswordRepeat] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const switchMode = (next: AuthMode): void => {
    setMode(next)
    setError(null)
    setPassword('')
    setPasswordRepeat('')
    setShowPassword(false)
  }

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (submitting) return
    setError(null)
    if (mode !== 'login') {
      if (password.length < 8) {
        setError('Das Passwort muss mindestens 8 Zeichen lang sein.')
        return
      }
      if (!/[A-Za-zÄÖÜäöüß]/.test(password) || !/\d/.test(password)) {
        setError('Das Passwort muss Buchstaben und mindestens eine Zahl enthalten.')
        return
      }
      if (password !== passwordRepeat) {
        setError('Die Passwörter stimmen nicht überein.')
        return
      }
      if (displayName.trim().length < 2) {
        setError('Bitte gib einen Anzeigenamen mit mindestens 2 Zeichen ein.')
        return
      }
    }
    setSubmitting(true)
    try {
      if (mode === 'setup') {
        await setupAdmin({ username: username.trim(), displayName: displayName.trim(), password })
      } else if (mode === 'register') {
        await register({ username: username.trim(), displayName: displayName.trim(), password })
      } else {
        await login({ username: username.trim(), password })
      }
    } catch (err) {
      setError(getErrorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  const isSetup = mode === 'setup'
  const isRegister = mode === 'register'

  return (
    <div className="auth-screen">
      <section className="auth-hero">
        <div className="auth-hero__bg" style={{ backgroundImage: `url(${GAME_ART.fivem})` }} aria-hidden="true" />
        <div className="auth-hero__shade" aria-hidden="true" />
        <div className="auth-hero__content">
          <div className="auth-brand">
            <Logo size={62} />
            <div>
              <span className="auth-brand__eyebrow">COMMUNITY LAUNCHER</span>
              <div className="auth-brand__name">
                BEERENBANDE <span>GAMING HUB</span>
              </div>
            </div>
          </div>

          <div className="auth-hero__copy">
            <span className="eyebrow">FÜNF SPIELE · EIN ZUHAUSE</span>
            <h2>
              Deine Community.
              <br />
              <em>Ein Klick.</em>
            </h2>
            <p>
              Alle Gameserver der Beerenbande an einem Ort. Echte Live-Daten, Favoriten, News und direkter Beitritt – ohne
              Suchen, ohne Umwege.
            </p>
          </div>

          <div className="auth-hero__games" aria-label="Unterstützte Spiele">
            {GAME_ORDER.map((gameId) => (
              <div key={gameId} className="auth-game-chip" style={{ backgroundImage: `url(${GAME_ART[gameId]})` }}>
                <span>{GAME_META[gameId].name}</span>
              </div>
            ))}
          </div>

          <ul className="auth-features">
            <li>
              <span className="auth-features__icon">
                <Radio size={17} />
              </span>
              <div>
                <strong>Live-Serverstatus</strong>
                <span>Echte Abfragen per Server-List-Ping, Steam A2S und FiveM-HTTP.</span>
              </div>
            </li>
            <li>
              <span className="auth-features__icon">
                <Zap size={17} />
              </span>
              <div>
                <strong>One-Click-Connect</strong>
                <span>Adresse prüfen, Spiel öffnen, verbinden – mit klarer Rückmeldung.</span>
              </div>
            </li>
            <li>
              <span className="auth-features__icon">
                <ShieldCheck size={17} />
              </span>
              <div>
                <strong>Sicher & gemeinsam</strong>
                <span>Alle PCs teilen sich Konten, Server und Chat über den Community-Dienst. Rollen und Rechte werden bei jeder Aktion geprüft.</span>
              </div>
            </li>
          </ul>

          <div className="auth-hero__foot">
            <Sparkles size={14} /> Minecraft · DayZ · Rust · ARK · FiveM
          </div>
        </div>
      </section>

      <section className="auth-panel">
        <MaintenanceBanner variant="auth" />
        <div className="auth-card">
          <div className="auth-card__head">
            <span className="eyebrow">{isSetup ? 'ERSTEINRICHTUNG' : isRegister ? 'MITGLIED WERDEN' : 'WILLKOMMEN ZURÜCK'}</span>
            <h1>{isSetup ? 'Erstelle das Admin-Konto' : isRegister ? 'Werde Teil der Beerenbande' : 'Schön, dass du da bist'}</h1>
            <p>
              {isSetup
                ? 'Das erste Konto verwaltet den Launcher und legt die Gameserver der Community an.'
                : isRegister
                  ? 'Erstelle dein Mitgliedskonto für Favoriten, Verlauf und persönliche Einstellungen.'
                  : 'Melde dich an, um deine Server, Favoriten und Community-News zu sehen.'}
            </p>
          </div>

          <form className="auth-form" onSubmit={(event) => void submit(event)} noValidate>
            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}

            {isSetup && (
              <div className="auth-setup-note">
                <ShieldCheck size={17} />
                <span>Das erste Konto erhält Administratorrechte. Weitere Mitglieder können sich danach selbst registrieren.</span>
              </div>
            )}

            {(isRegister || isSetup) && (
              <label className="field">
                <span className="field__label">Anzeigename</span>
                <div className="input-icon">
                  <UserRound size={17} />
                  <input
                    className="input"
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                    placeholder="Wie sollen dich die anderen nennen?"
                    autoComplete="name"
                    maxLength={32}
                    disabled={submitting}
                  />
                </div>
              </label>
            )}

            <label className="field">
              <span className="field__label">Benutzername</span>
              <div className="input-icon">
                <UserRound size={17} />
                <input
                  className="input"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder="z. B. beere.max"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={24}
                  disabled={submitting}
                />
              </div>
            </label>

            <label className="field">
              <span className="field__label">Passwort</span>
              <div className="input-icon">
                <LockKeyhole size={17} />
                <input
                  className="input"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={mode === 'login' ? 'Dein Passwort' : 'Mindestens 8 Zeichen mit Buchstaben & Zahl'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  disabled={submitting}
                />
                <button
                  type="button"
                  className="input-icon__button"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? 'Passwort verbergen' : 'Passwort anzeigen'}
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </label>

            {mode !== 'login' && (
              <label className="field">
                <span className="field__label">Passwort wiederholen</span>
                <div className="input-icon">
                  <LockKeyhole size={17} />
                  <input
                    className="input"
                    type={showPassword ? 'text' : 'password'}
                    value={passwordRepeat}
                    onChange={(event) => setPasswordRepeat(event.target.value)}
                    placeholder="Passwort erneut eingeben"
                    autoComplete="new-password"
                    disabled={submitting}
                  />
                </div>
              </label>
            )}

            <button type="submit" className="btn btn--primary btn--large auth-submit" disabled={submitting}>
              {submitting ? <Spinner size={18} /> : null}
              {isSetup ? 'Admin-Konto erstellen & starten' : isRegister ? 'Konto erstellen' : 'Anmelden'}
              {!submitting && <ArrowRight size={18} />}
            </button>
          </form>

          <div className="auth-card__switch">
            {hasUsers && mode === 'login' && (
              <p>
                Noch kein Konto?{' '}
                <button type="button" className="text-link" onClick={() => switchMode('register')}>
                  Jetzt registrieren
                </button>
              </p>
            )}
            {hasUsers && mode === 'register' && (
              <p>
                Schon Mitglied?{' '}
                <button type="button" className="text-link" onClick={() => switchMode('login')}>
                  Zur Anmeldung
                </button>
              </p>
            )}
            {isSetup && (
              <p className="auth-card__hint">
                Passwörter werden sicher mit Scrypt gehasht gespeichert – niemals im Klartext.
              </p>
            )}
          </div>
        </div>

        <div className="auth-panel__foot">
          <span>BEERENBANDE GAMING HUB</span>
          <span>
            Version {bootstrap?.version ?? '1.0.0'} · {bootstrap?.isDesktop ? 'Desktop-App' : 'Web-App'}
          </span>
        </div>
      </section>
    </div>
  )
}
