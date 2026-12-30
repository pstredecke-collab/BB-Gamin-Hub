import { useApp } from '@/context/AppContext'

export function Titlebar(): React.JSX.Element {
  const { bootstrap } = useApp()
  return (
    <header className="titlebar" aria-hidden="true">
      <div className="titlebar__left">
        <span className="titlebar__pulse" />
        <span className="titlebar__brand">BB GAMING HUB</span>
        <span className="titlebar__slash">/</span>
        <span className="titlebar__tag">COMMUNITY LAUNCHER</span>
      </div>
      <div className="titlebar__right">
        <span className="titlebar__version">v{bootstrap?.version ?? '1.0.0'}</span>
      </div>
    </header>
  )
}
