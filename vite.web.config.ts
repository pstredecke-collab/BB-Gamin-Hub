import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const root = resolve(__dirname)
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { version: string }
/** Identifies this build; the web app polls /version.json and offers a reload when it changes. */
const buildId = `${pkg.version}-${Date.now().toString(36)}`

/**
 * Browser build of the renderer (installable web app for phones and PCs).
 * `npm run dev:web` uses the local dev API (`/__bb_dev__`); the production build
 * talks directly to the community service on the same origin (`/invoke`, `/events`, `/health`).
 * The Windows app is built with electron-vite (see electron.vite.config.ts).
 */
function webVersionPlugin(): Plugin {
  return {
    name: 'beerenbande-web-version',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ version: pkg.version, buildId })
      })
    }
  }
}

function webCspPlugin(): Plugin {
  return {
    name: 'beerenbande-web-csp',
    transformIndexHtml(html, ctx) {
      const isDev = Boolean(ctx.server)
      const csp = isDev
        ? "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' ws: wss: http: https:"
        : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'"
      return html.replace('<!--APP_CSP-->', `<meta http-equiv="Content-Security-Policy" content="${csp}" />`)
    }
  }
}

const proxy = {
  '/invoke': { target: 'http://127.0.0.1:5190', changeOrigin: false },
  '/events': { target: 'http://127.0.0.1:5190', changeOrigin: false },
  '/health': { target: 'http://127.0.0.1:5190', changeOrigin: false },
  '/__bb_dev__': { target: 'http://127.0.0.1:5180', changeOrigin: false }
}

export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __WEB_BUILD_ID__: JSON.stringify(buildId)
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/renderer/src'),
      '@shared': resolve(__dirname, 'src/shared')
    }
  },
  plugins: [react(), webCspPlugin(), webVersionPlugin()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    proxy
  },
  preview: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    proxy
  },
  build: {
    outDir: resolve(__dirname, 'dist-web'),
    emptyOutDir: true
  }
})
