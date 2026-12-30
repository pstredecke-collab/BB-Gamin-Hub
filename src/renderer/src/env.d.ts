/// <reference types="vite/client" />

import type { DesktopBridge } from '@shared/api'

declare global {
  interface Window {
    beerenbande?: DesktopBridge
  }
  /** Injected by vite.web.config.ts; undefined in the Electron build. */
  const __APP_VERSION__: string | undefined
  /** Build identifier of the web app; undefined in the Electron build. */
  const __WEB_BUILD_ID__: string | undefined
}

export {}
