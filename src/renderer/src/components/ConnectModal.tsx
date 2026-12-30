import { useEffect, useState } from 'react'
import { Check, CircleCheck, CircleX, Copy, Info, LoaderCircle, Radio, ShieldCheck, TriangleAlert } from 'lucide-react'
import { Modal } from './Modal'
import { GameTile, Spinner } from './ui'
import { useApp } from '@/context/AppContext'
import { api, getErrorMessage } from '@/lib/api'
import { cn, formatAddress } from '@/lib/format'

export function ConnectModal(): React.JSX.Element {
  const { connectFlow, closeConnectFlow, gamesById, toast } = useApp()
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    setCopied(false)
  }, [connectFlow?.server.id, connectFlow?.result?.ok])

  if (!connectFlow) return <></>

  const { server, pending, result } = connectFlow
  const game = gamesById[server.gameId]
  const address = formatAddress(server.host, server.port)
  const closeDisabled = pending

  const handleCopy = async (): Promise<void> => {
    try {
      const res = await api('servers.copyAddress', { id: server.id })
      setCopied(true)
      toast.success('Adresse kopiert', res.address)
    } catch (error) {
      toast.error('Kopieren fehlgeschlagen', getErrorMessage(error))
    }
  }

  return (
    <Modal
      open
      onClose={closeConnectFlow}
      closeDisabled={closeDisabled}
      size="md"
      className="connect-modal"
      eyebrow={pending ? 'One-Click-Connect' : result?.ok ? 'Verbindung ausgelöst' : 'Verbindung nicht möglich'}
      title={pending ? 'Verbindung wird vorbereitet …' : result?.ok ? 'Viel Spaß auf dem Server!' : 'Das hat nicht geklappt.'}
      footer={
        pending ? (
          <div className="connect-modal__pending-note">
            <Spinner size={15} /> Adresse prüfen · Client öffnen · Verbindung auslösen
          </div>
        ) : (
          <>
            {!result?.copiedAddress && !copied && (
              <button type="button" className="btn btn--ghost" onClick={() => void handleCopy()}>
                <Copy size={16} /> Adresse kopieren
              </button>
            )}
            {(result?.copiedAddress || copied) && (
              <span className="connect-modal__copied">
                <Check size={15} /> Adresse kopiert
              </span>
            )}
            <button type="button" className="btn btn--primary" onClick={closeConnectFlow}>
              Schließen
            </button>
          </>
        )
      }
    >
      <div className="connect-server">
        <GameTile gameId={server.gameId} accent={game?.accent} size="lg" />
        <div className="connect-server__info">
          <div className="connect-server__name">{server.name}</div>
          <div className="connect-server__meta">
            <span>{game?.name ?? server.gameId}</span>
            <span className="dot-sep" />
            <code>{address}</code>
          </div>
        </div>
        <span className={cn('connect-pulse', pending && 'is-active')} aria-hidden="true">
          {pending ? <LoaderCircle size={22} className="spin" /> : result?.ok ? <Radio size={22} /> : <TriangleAlert size={22} />}
        </span>
      </div>

      {pending && (
        <div className="connect-pending">
          <div className="connect-pending__bar">
            <span />
          </div>
          <p>Die Serveradresse wird geprüft und die Übergabe an das Spiel vorbereitet. Das dauert nur einen Moment.</p>
        </div>
      )}

      {!pending && result && (
        <>
          <div className={cn('connect-result', result.ok ? 'is-ok' : 'is-error')}>
            <span className="connect-result__icon">
              {result.ok ? <CircleCheck size={20} /> : <CircleX size={20} />}
            </span>
            <div>
              <div className="connect-result__message">{result.message}</div>
              {result.method !== '–' && <div className="connect-result__method">{result.method}</div>}
            </div>
          </div>

          <ol className="connect-steps">
            {result.steps.map((step, index) => (
              <li key={`${step.key}-${index}`} className={cn('connect-step', `is-${step.status}`)}>
                <span className="connect-step__marker">
                  {step.status === 'ok' ? <Check size={14} /> : step.status === 'error' ? <CircleX size={14} /> : <Info size={14} />}
                </span>
                <div className="connect-step__content">
                  <div className="connect-step__label">{step.label}</div>
                  {step.detail && <div className="connect-step__detail">{step.detail}</div>}
                </div>
              </li>
            ))}
          </ol>

          {result.ok && (
            <div className="connect-hint connect-hint--info">
              <ShieldCheck size={17} />
              <div>
                <strong>Voraussetzung:</strong> Das Spiel bzw. Steam muss installiert und angemeldet sein. Der Launcher prüft die
                Adresse, startet das Spiel aber erst, wenn der Client korrekt eingerichtet ist.
              </div>
            </div>
          )}

          {result.hint && (
            <div className="connect-hint">
              <Info size={17} />
              <div>
                <strong>Falls es nicht automatisch klappt:</strong> {result.hint}
              </div>
            </div>
          )}
        </>
      )}
    </Modal>
  )
}
