// Bundles scripts/community-server.ts with esbuild (so path aliases and TypeScript work)
// and runs it inside this Node process. Start with `npm run community:server`.
import { build } from 'esbuild'
import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outfile = join(root, '.dev', 'community-server.bundle.mjs')
mkdirSync(dirname(outfile), { recursive: true })

await build({
  entryPoints: [join(root, 'scripts/community-server.ts')],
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
