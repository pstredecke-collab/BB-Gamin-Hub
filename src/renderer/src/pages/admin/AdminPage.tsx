import { useSearchParams, Link } from 'react-router-dom'
import { Gamepad2, Lock, Megaphone, Newspaper, Server, ShieldCheck, Users, Wrench } from 'lucide-react'
import { useApp } from '@/context/AppContext'
import { cn } from '@/lib/format'
import { Badge } from '@/components/ui'
import { AdminServersPanel } from './AdminServersPanel'
import { AdminGamesPanel } from './AdminGamesPanel'
import { AdminUsersPanel } from './AdminUsersPanel'
import { AdminNewsPanel } from './AdminNewsPanel'
import { AdminAnnouncementsPanel } from './AdminAnnouncementsPanel'
import { AdminMaintenancePanel } from './AdminMaintenancePanel'

type AdminTab = 'servers' | 'games' | 'users' | 'news' | 'announcements' | 'maintenance'

const TABS: Array<{ id: AdminTab; label: string; icon: typeof Server }> = [
  { id: 'servers', label: 'Server', icon: Server },
  { id: 'games', label: 'Spiele', icon: Gamepad2 },
  { id: 'users', label: 'Benutzer', icon: Users },
  { id: 'news', label: 'News & Events', icon: Newspaper },
  { id: 'announcements', label: 'Ankündigungen', icon: Megaphone },
  { id: 'maintenance', label: 'Wartung', icon: Wrench }
]

export function AdminPage(): React.JSX.Element {
  const { isAdmin } = useApp()
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab')
  const activeTab: AdminTab = TABS.some((tab) => tab.id === tabParam) ? (tabParam as AdminTab) : 'servers'

  if (!isAdmin) {
    return (
      <div className="panel access-denied">
        <div className="access-denied__icon">
          <Lock size={30} />
        </div>
        <h2>Kein Zugriff auf das Admin-Center</h2>
        <p>
          Dieser Bereich ist Administratoren vorbehalten. Rollen und Berechtigungen werden bei jeder Aktion im Hauptprozess geprüft –
          ein manueller Aufruf der Adresse ändert daran nichts.
        </p>
        <Link to="/" className="btn btn--primary">
          Zurück zum Dashboard
        </Link>
      </div>
    )
  }

  const selectTab = (tab: AdminTab): void => {
    const params = new URLSearchParams(searchParams)
    params.set('tab', tab)
    setSearchParams(params, { replace: true })
  }

  return (
    <div className="admin-page">
      <div className="admin-tabs-bar panel">
        <div className="admin-tabs" role="tablist" aria-label="Admin-Bereiche">
          {TABS.map((tab) => {
            const Icon = tab.icon
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className={cn('admin-tab', activeTab === tab.id && 'is-active')}
                onClick={() => selectTab(tab.id)}
              >
                <Icon size={16} />
                {tab.label}
              </button>
            )
          })}
        </div>
        <Badge tone="violet" dot>
          <ShieldCheck size={12} /> Admin-Rechte aktiv
        </Badge>
      </div>

      <section className="panel admin-content">
        {activeTab === 'servers' && <AdminServersPanel />}
        {activeTab === 'games' && <AdminGamesPanel />}
        {activeTab === 'users' && <AdminUsersPanel />}
        {activeTab === 'news' && <AdminNewsPanel />}
        {activeTab === 'announcements' && <AdminAnnouncementsPanel />}
        {activeTab === 'maintenance' && <AdminMaintenancePanel />}
      </section>
    </div>
  )
}
