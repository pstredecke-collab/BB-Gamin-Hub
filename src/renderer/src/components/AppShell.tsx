import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  Info,
  LayoutDashboard,
  Lightbulb,
  LogOut,
  Mail,
  Megaphone,
  Menu,
  MessagesSquare,
  Mic,
  Newspaper,
  Radio,
  RefreshCw,
  Rocket,
  Server,
  Settings,
  ShieldCheck,
  Star,
  UserRound,
  Users,
  Wrench,
  X
} from 'lucide-react'
import { useApp } from '@/context/AppContext'
import { Avatar, Logo, Spinner } from '@/components/ui'
import { Titlebar } from '@/components/Titlebar'
import { ConnectModal } from '@/components/ConnectModal'
import { MaintenanceBanner } from '@/components/MaintenanceBanner'
import { WebUpdateBanner } from '@/components/WebUpdateBanner'
import { cn, formatRelative, roleLabel } from '@/lib/format'
import type { AnnouncementLevel } from '@shared/types'

const PAGE_META: Array<{ match: (path: string) => boolean; eyebrow: string; title: string; subtitle?: string }> = [
  { match: (path) => path === '/', eyebrow: 'Übersicht', title: 'Dashboard' },
  { match: (path) => path.startsWith('/servers'), eyebrow: 'Übersicht', title: 'Serverbrowser' },
  { match: (path) => path.startsWith('/member-servers'), eyebrow: 'Übersicht', title: 'Server von Mitgliedern' },
  { match: (path) => path.startsWith('/favorites'), eyebrow: 'Übersicht', title: 'Favoriten' },
  { match: (path) => path.startsWith('/news'), eyebrow: 'Community', title: 'News & Events' },
  { match: (path) => path.startsWith('/community'), eyebrow: 'Community', title: 'Community live' },
  { match: (path) => path.startsWith('/chat'), eyebrow: 'Community', title: 'Community-Chat' },
  { match: (path) => path.startsWith('/voice'), eyebrow: 'Community', title: 'Sprachchat' },
  { match: (path) => path.startsWith('/messages'), eyebrow: 'Community', title: 'Nachrichten' },
  { match: (path) => path.startsWith('/proposals'), eyebrow: 'Community', title: 'Vorschläge' },
  { match: (path) => path.startsWith('/profile'), eyebrow: 'Community', title: 'Profil' },
  { match: (path) => path.startsWith('/settings'), eyebrow: 'Community', title: 'Einstellungen' },
  { match: (path) => path.startsWith('/admin'), eyebrow: 'Administration', title: 'Admin-Center' }
]

function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }): React.JSX.Element {
  const { session, isAdmin, servers, presence, onlineEnabledInfo, bootstrap, openDiscord, logout, refreshing, refreshAllStatuses, dmUnread } =
    useApp()
  const navigate = useNavigate()
  const [loggingOut, setLoggingOut] = useState(false)
  if (!session) return <></>

  const approvedServers = servers.filter((server) => server.reviewStatus === 'approved')
  const favoritesCount = approvedServers.filter((server) => server.favorite && server.enabled).length
  const memberServerCount = approvedServers.filter((server) => server.ownerId !== null).length
  const live = onlineEnabledInfo

  const handleLogout = async (): Promise<void> => {
    if (loggingOut) return
    setLoggingOut(true)
    await logout()
    setLoggingOut(false)
  }

  const navClass = ({ isActive }: { isActive: boolean }): string => cn('nav-item', isActive && 'is-active')

  return (
    <aside className={cn('sidebar', open && 'is-open')}>
      <div className="sidebar__brand">
        <Logo size={46} />
        <div className="brand-text">
          <div className="brand-text__name">BEERENBANDE</div>
          <div className="brand-text__sub">GAMING HUB</div>
        </div>
        <button type="button" className="sidebar__close" onClick={onClose} aria-label="Menü schließen">
          <X size={18} />
        </button>
      </div>

      <nav className="sidebar__nav" aria-label="Hauptnavigation">
        <div className="nav-label">Übersicht</div>
        <NavLink to="/" end className={navClass}>
          <LayoutDashboard size={18} />
          <span>Dashboard</span>
        </NavLink>
        <NavLink to="/servers" className={navClass}>
          <Server size={18} />
          <span>Serverbrowser</span>
          {approvedServers.length > 0 && <span className="nav-count">{approvedServers.length}</span>}
        </NavLink>
        <NavLink to="/member-servers" className={navClass}>
          <Users size={18} />
          <span>Server von Mitgliedern</span>
          {memberServerCount > 0 && <span className="nav-count">{memberServerCount}</span>}
        </NavLink>
        <NavLink to="/favorites" className={navClass}>
          <Star size={18} />
          <span>Favoriten</span>
          {favoritesCount > 0 && <span className="nav-count nav-count--accent">{favoritesCount}</span>}
        </NavLink>
        <NavLink to="/news" className={navClass}>
          <Newspaper size={18} />
          <span>News & Events</span>
        </NavLink>

        <div className="nav-label nav-label--spaced">Community</div>
        <NavLink to="/community" className={navClass}>
          <Radio size={18} />
          <span>Community live</span>
          {presence.length > 0 && <span className="nav-count nav-count--live">{presence.length}</span>}
        </NavLink>
        <NavLink to="/chat" className={navClass}>
          <MessagesSquare size={18} />
          <span>Community-Chat</span>
        </NavLink>
        <NavLink to="/voice" className={navClass}>
          <Mic size={18} />
          <span>Sprachchat</span>
        </NavLink>
        <NavLink to="/messages" className={navClass}>
          <Mail size={18} />
          <span>Nachrichten</span>
          {dmUnread > 0 && <span className="nav-count nav-count--accent">{dmUnread}</span>}
        </NavLink>
        <NavLink to="/proposals" className={navClass}>
          <Lightbulb size={18} />
          <span>Vorschläge</span>
        </NavLink>
        <NavLink to="/profile" className={navClass}>
          <UserRound size={18} />
          <span>Mein Profil</span>
        </NavLink>
        <NavLink to="/settings" className={navClass}>
          <Settings size={18} />
          <span>Einstellungen</span>
        </NavLink>

        {isAdmin && (
          <>
            <div className="nav-label nav-label--spaced">Administration</div>
            <NavLink to="/admin" className={navClass}>
              <ShieldCheck size={18} />
              <span>Admin-Center</span>
              <span className="nav-admin-dot" title="Nur für Administratoren" />
            </NavLink>
          </>
        )}
      </nav>

      <div className="sidebar__bottom">
        <div className="sidebar-live">
          <div className="sidebar-live__head">
            <span className="sidebar-live__title">
              <Activity size={14} /> Live-System
            </span>
            <button
              type="button"
              className="sidebar-live__refresh"
              onClick={() => void refreshAllStatuses()}
              disabled={refreshing || servers.length === 0}
              title="Alle Serverstatus aktualisieren"
              aria-label="Alle Serverstatus aktualisieren"
            >
              <RefreshCw size={14} className={refreshing ? 'spin' : undefined} />
            </button>
          </div>
          {live.total > 0 ? (
            <>
              <div className="sidebar-live__value">
                <strong>{live.online}</strong> von {live.total} Servern online
              </div>
              <div className="sidebar-live__bar">
                <span style={{ width: `${live.total > 0 ? Math.round((live.online / live.total) * 100) : 0}%` }} />
              </div>
              <div className="sidebar-live__sub">
                {live.players !== null ? `${live.players} Spieler online` : 'Keine Live-Spielerzahlen verfügbar'}
              </div>
            </>
          ) : (
            <div className="sidebar-live__empty">
              {servers.length === 0 ? 'Noch keine Server eingetragen.' : 'Keine aktiven Server – Spiel oder Server deaktiviert.'}
            </div>
          )}
        </div>

        {bootstrap?.discordUrl && (
          <button type="button" className="sidebar-discord" onClick={() => void openDiscord()}>
            <span className="sidebar-discord__icon">
              <Megaphone size={16} />
            </span>
            <span>
              <strong>Discord-Community</strong>
              <small>Community beitreten</small>
            </span>
          </button>
        )}

        <div className="user-card">
          <button type="button" className="user-card__profile" onClick={() => navigate('/profile')} title="Profil öffnen">
            <Avatar name={session.user.displayName} src={session.user.avatar} size={38} />
            <span className="user-card__text">
              <strong>{session.user.displayName}</strong>
              <small>
                @{session.user.username} · {roleLabel(session.user.role, session.user.isOwner)}
              </small>
            </span>
          </button>
          <button type="button" className="icon-btn user-card__logout" onClick={() => void handleLogout()} disabled={loggingOut} title="Abmelden" aria-label="Abmelden">
            {loggingOut ? <Spinner size={16} /> : <LogOut size={17} />}
          </button>
        </div>
      </div>
    </aside>
  )
}

function Topbar({ onMenu }: { onMenu: () => void }): React.JSX.Element {
  const { session, servers, onlineEnabledInfo, refreshing, refreshAllStatuses } = useApp()
  const location = useLocation()
  const meta = PAGE_META.find((entry) => entry.match(location.pathname))
  const live = onlineEnabledInfo
  const title = meta?.title ?? 'Dashboard'
  const subtitle =
    location.pathname === '/'
      ? `Willkommen zurück, ${session?.user.displayName ?? ''}. Hier ist der Puls eurer Community.`
      : location.pathname.startsWith('/servers')
        ? 'Alle Gameserver der Community an einem Ort – mit echtem Live-Status.'
        : location.pathname.startsWith('/member-servers')
          ? 'Server, die Mitglieder der Community selbst eingetragen haben – mit echtem Live-Status.'
          : location.pathname.startsWith('/favorites')
          ? 'Deine gespeicherten Lieblingsserver für den schnellen Beitritt.'
          : location.pathname.startsWith('/news')
            ? 'Ankündigungen, Wartungen, Neuigkeiten und Community-Termine.'
            : location.pathname.startsWith('/community')
              ? 'Wer ist online, wer spielt gerade und wer sucht eine Gruppe – live für die ganze Community.'
            : location.pathname.startsWith('/chat')
              ? 'Ein Chat für alle Mitglieder der Beerenbande – schreib mit, was gerade läuft.'
            : location.pathname.startsWith('/voice')
              ? 'Sprachchat wie Discord – nur Sprache: eigene Räume, öffentlich oder mit Passwort geschützt.'
              : location.pathname.startsWith('/messages')
                ? 'Private Nachrichten – nur du und das Mitglied, mit dem du schreibst, können sie lesen.'
                : location.pathname.startsWith('/proposals')
                ? 'Schlagt neue Gameserver vor und stimmt ab, welche Server in den Launcher kommen.'
                : location.pathname.startsWith('/profile')
              ? 'Dein Konto, dein Verlauf und deine persönlichen Daten.'
              : location.pathname.startsWith('/settings')
                ? 'Darstellung, Verhalten, Daten und Updates.'
                : 'Server, Spiele, Benutzer, News und Ankündigungen verwalten.'

  return (
    <div className="topbar">
      <button type="button" className="topbar__menu" onClick={onMenu} aria-label="Menü öffnen" title="Menü">
        <Menu size={20} />
      </button>
      <div className="topbar__title">
        <span className="eyebrow">{meta?.eyebrow ?? 'Übersicht'}</span>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      <div className="topbar__actions">
        <div
          className={cn('live-pill', live.online > 0 && 'is-live')}
          title="Erreichbare aktive Server laut letzter Statusabfrage"
        >
          <span className="live-pill__dot" />
          <div>
            <strong>
              {live.total > 0 ? `${live.online} / ${live.total} online` : 'Keine aktiven Server'}
            </strong>
            <small>{live.players !== null && live.online > 0 ? `${live.players} Spieler live` : 'Live-Status'}</small>
          </div>
        </div>
        <button
          type="button"
          className="btn btn--ghost topbar__refresh"
          onClick={() => void refreshAllStatuses()}
          disabled={refreshing}
          title="Alle Serverstatus jetzt abfragen"
        >
          <RefreshCw size={16} className={refreshing ? 'spin' : undefined} />
          {refreshing ? 'Aktualisiere …' : 'Status aktualisieren'}
        </button>
      </div>
    </div>
  )
}

const ANNOUNCEMENT_ICONS: Record<AnnouncementLevel, typeof Info> = {
  info: Info,
  warning: AlertTriangle,
  maintenance: Wrench,
  update: Rocket
}

function AnnouncementBanner(): React.JSX.Element | null {
  const { announcements } = useApp()
  const [dismissed, setDismissed] = useState<Set<number>>(new Set())
  const visible = announcements.filter((item) => !dismissed.has(item.id)).slice(0, 3)
  if (visible.length === 0) return null

  return (
    <div className="announcement-stack">
      {visible.map((item) => {
        const Icon = ANNOUNCEMENT_ICONS[item.level]
        return (
          <div key={item.id} className={cn('announcement', `announcement--${item.level}`)} role="status">
            <span className="announcement__icon">
              <Icon size={17} />
            </span>
            <div className="announcement__content">
              <strong>{item.title}</strong>
              <span>{item.message}</span>
              {item.expiresAt && <small>Gültig bis {formatRelative(item.expiresAt)}</small>}
            </div>
            <button
              type="button"
              className="announcement__close"
              onClick={() => setDismissed((previous) => new Set(previous).add(item.id))}
              aria-label="Ankündigung ausblenden"
            >
              <X size={15} />
            </button>
          </div>
        )
      })}
    </div>
  )
}

export function AppShell(): React.JSX.Element {
  const location = useLocation()
  const [navOpen, setNavOpen] = useState(false)
  const isChat = location.pathname.startsWith('/chat') || location.pathname.startsWith('/messages')

  useEffect(() => {
    setNavOpen(false)
  }, [location.pathname])

  return (
    <div className="app-frame">
      <Titlebar />
      <div className="app-body">
        <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
        {navOpen && <button type="button" className="sidebar-backdrop" aria-label="Menü schließen" onClick={() => setNavOpen(false)} />}
        <div className="app-main">
          <WebUpdateBanner />
          <MaintenanceBanner />
          <Topbar onMenu={() => setNavOpen(true)} />
          <AnnouncementBanner />
          <main className={cn('page-scroll', isChat && 'page-scroll--chat')} key={location.pathname}>
            <div className="page-enter">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
      <ConnectModal />
    </div>
  )
}
