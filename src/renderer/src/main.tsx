import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import '@fontsource/rajdhani/latin-500.css'
import '@fontsource/rajdhani/latin-600.css'
import '@fontsource/rajdhani/latin-700.css'
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/inter/latin-700.css'
import './styles/base.css'
import './styles/layout.css'
import './styles/pages.css'
import './styles/admin.css'
import './styles/mobile.css'
import { installDevBridge } from './lib/devBridge'
import { installWebBridge } from './lib/webBridge'
import { AppProvider } from './context/AppContext'
import App from './App'

installDevBridge()
installWebBridge()

const swHostAllowed =
  window.location.protocol === 'https:' ||
  window.location.hostname === 'localhost' ||
  window.location.hostname === '127.0.0.1'

if (import.meta.env.PROD && 'serviceWorker' in navigator && swHostAllowed) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
}

const container = document.getElementById('root')
if (!container) throw new Error('Root-Element nicht gefunden.')

createRoot(container).render(
  <StrictMode>
    <HashRouter>
      <AppProvider>
        <App />
      </AppProvider>
    </HashRouter>
  </StrictMode>
)
