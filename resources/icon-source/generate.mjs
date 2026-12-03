import { readFileSync, writeFileSync } from 'node:fs'
import {
  decodePng,
  encodeIco,
  encodePng,
  ICO_FRAME_SIZES,
  resizeImage
} from '../../config/scripts/desktop-distribution/windows/trim-windows-icon-source.mjs'

const source = decodePng(readFileSync(new URL('orcabrains.png', import.meta.url)))
if (source.width !== source.height) {
  throw new Error('The OrcaBrains icon source must be square.')
}

const frames = new Map()
function frame(size) {
  if (!frames.has(size)) {
    frames.set(size, resizeImage(source, size, size))
  }
  return frames.get(size)
}

function write(path, bytes) {
  writeFileSync(new URL(`../${path}`, import.meta.url), bytes)
}

write('build/icon.png', encodePng(frame(1024)))
const windowIcon = encodePng(frame(256))
for (const path of ['icon.png', 'icon-dev.png', 'icon-dev-mac.png']) {
  write(path, windowIcon)
}
write('build/icon.ico', encodeIco(ICO_FRAME_SIZES.map(frame)))

const macSizes = [
  ['icp4', 16],
  ['icp5', 32],
  ['icp6', 64],
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
  ['ic11', 32],
  ['ic12', 64],
  ['ic13', 256],
  ['ic14', 512]
]
function icnsHeader(type, length) {
  const header = Buffer.alloc(8)
  header.write(type, 0, 4, 'ascii')
  header.writeUInt32BE(length, 4)
  return header
}

const chunks = macSizes.flatMap(([type, size]) => {
  const png = encodePng(frame(size))
  return [icnsHeader(type, png.length + 8), png]
})
const length = chunks.reduce((sum, chunk) => sum + chunk.length, 8)
write('build/icon.icns', Buffer.concat([icnsHeader('icns', length), ...chunks], length))
