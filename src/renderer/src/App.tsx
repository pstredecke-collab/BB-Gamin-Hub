import { Navigate, Route, Routes } from 'react-router-dom'
import { useApp } from '@/context/AppContext'
import { Titlebar } from '@/components/Titlebar'
import { ToastViewport } from '@/components/ToastViewport'
import { AppShell } from '@/components/AppShell'
import { Logo, Spinner } from '@/components/ui'
import { BootErrorScreen } from '@/components/BootErrorScreen'
import { WebUpdateBanner } from '@/components/WebUpdateBanner'
import { AuthScreen } from '@/pages/AuthScreen'
import { DashboardPage } from '@/pages/DashboardPage'
import { ServersPage } from '@/pages/ServersPage'
import { MemberServersPage } from '@/pages/MemberServersPage'
import { NewsPage } from '@/pages/NewsPage'
import { ChatPage } from '@/pages/ChatPage'
import { VoicePage } from '@/pages/VoicePage'
import { MessagesPage } from '@/pages/MessagesPage'
import { CommunityPage } from '@/pages/CommunityPage'
import { ProposalsPage } from '@/pages/ProposalsPage'
import { ProfilePage } from '@/pages/ProfilePage'
import { SettingsPage } from '@/pages/SettingsPage'
import { AdminPage } from '@/pages/admin/AdminPage'

export default function App(): React.JSX.Element {
  const { booting, bootError, session, retryBootstrap } = useApp()

  if (booting) {
    return (
      <div className="splash-screen">
        <div className="splash-screen__glow" aria-hidden="true" />
        <Logo size={104} className="splash-screen__logo" />
        <div className="splash-screen__title">
          BEERENBANDE <span>GAMING HUB</span>
        </div>
        <p className="splash-screen__text">Dein Community-Launcher wird vorbereitet …</p>
        <Spinner size={22} />
      </div>
    )
  }

  if (bootError) {
    return <BootErrorScreen message={bootError} onRetry={retryBootstrap} />
  }

  if (!session) {
    return (
      <div className="app-frame app-frame--auth">
        <Titlebar />
        <WebUpdateBanner />
        <AuthScreen />
        <ToastViewport />
      </div>
    )
  }

  return (
    <>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/servers" element={<ServersPage />} />
          <Route path="/member-servers" element={<MemberServersPage />} />
          <Route path="/favorites" element={<ServersPage favoritesMode />} />
          <Route path="/news" element={<NewsPage />} />
          <Route path="/community" element={<CommunityPage />} />
          <Route path="/chat" element={<ChatPage />} />
          <Route path="/voice" element={<VoicePage />} />
          <Route path="/messages" element={<MessagesPage />} />
          <Route path="/proposals" element={<ProposalsPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <ToastViewport />
    </>
  )
}
