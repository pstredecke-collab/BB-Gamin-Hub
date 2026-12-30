// Bundles scripts/dev-api.ts with esbuild (so path aliases and TypeScript work)
// and runs it inside this Node process for the browser preview stack.
import { build } from 'esbuild'
import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outfile = join(root, '.dev', 'dev-api.bundle.mjs')
mkdirSync(dirname(outfile), { recursive: true })

await build({
  entryPoints: [join(root, 'scripts/dev-api.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  alias: {
    '@shared': join(root, 'src/shared')
  },
  logLevel: 'warning'
})

await import(`${pathToFileURL(outfile).href}?t=${Date.now()}`)
