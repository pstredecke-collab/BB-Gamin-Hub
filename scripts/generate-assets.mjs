// Generates the app icon, tray icon and ICO from assets/logo.svg
// and optimizes the generated game artworks to WebP.
import { mkdir, readFile, writeFile, readdir, unlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const logoSvg = await readFile(join(root, 'assets/logo.svg'))

await mkdir(join(root, 'build'), { recursive: true })
await mkdir(join(root, 'resources'), { recursive: true })

// Pre-rendered PNGs used directly by the launcher and the tray.
const logoPng = await sharp(logoSvg, { density: 384 }).resize(1024, 1024).png().toBuffer()
await writeFile(join(root, 'build/icon.png'), logoPng)
await writeFile(join(root, 'resources/icon.png'), logoPng)

const icon256 = await sharp(logoSvg, { density: 384 }).resize(256, 256).png().toBuffer()
await writeFile(join(root, 'build/icon-256.png'), icon256)

const tray = await sharp(logoSvg, { density: 384 }).resize(32, 32).png().toBuffer()
await writeFile(join(root, 'resources/tray.png'), tray)
const trayLarge = await sharp(logoSvg, { density: 384 }).resize(64, 64).png().toBuffer()
await writeFile(join(root, 'resources/tray@2x.png'), trayLarge)

// Build a multi-resolution Windows .ico (PNG-compressed entries, supported since Vista).
const icoSizes = [16, 24, 32, 48, 64, 128, 256]
const icoImages = []
for (const size of icoSizes) {
  icoImages.push({ size, data: await sharp(logoSvg, { density: 384 }).resize(size, size).png().toBuffer() })
}
const headerSize = 6 + icoImages.length * 16
let offset = headerSize
const header = Buffer.alloc(headerSize)
header.writeUInt16LE(0, 0) // reserved
header.writeUInt16LE(1, 2) // icon type
header.writeUInt16LE(icoImages.length, 4)
icoImages.forEach((image, index) => {
  const base = 6 + index * 16
  header.writeUInt8(image.size >= 256 ? 0 : image.size, base)
  header.writeUInt8(image.size >= 256 ? 0 : image.size, base + 1)
  header.writeUInt8(0, base + 2)
  header.writeUInt8(0, base + 3)
  header.writeUInt16LE(1, base + 4) // planes
  header.writeUInt16LE(32, base + 6) // bit depth
  header.writeUInt32LE(image.data.length, base + 8)
  header.writeUInt32LE(offset, base + 12)
  offset += image.data.length
})
const ico = Buffer.concat([header, ...icoImages.map((image) => image.data)])
await writeFile(join(root, 'build/icon.ico'), ico)
await writeFile(join(root, 'resources/icon.ico'), ico)

// Optimize generated game artworks.
const artworkDir = join(root, 'src/renderer/src/assets/artwork')
if (existsSync(artworkDir)) {
  const files = await readdir(artworkDir)
  for (const game of ['minecraft', 'dayz', 'rust', 'ark', 'fivem']) {
    const raw = files.find((file) => new RegExp(`^${game}-raw\\.(jpe?g|png|webp)$`, 'i').test(file))
    if (!raw) continue
    const input = join(artworkDir, raw)
    await sharp(input)
      .resize(1280, 692, { fit: 'cover', position: 'attention' })
      .webp({ quality: 84, effort: 5 })
      .toFile(join(artworkDir, `${game}.webp`))
    await unlink(input)
    console.log(`Artwork optimized: ${game}.webp`)
  }
}

console.log('Assets generated: build/icon.ico, build/icon.png, resources/tray.png')
