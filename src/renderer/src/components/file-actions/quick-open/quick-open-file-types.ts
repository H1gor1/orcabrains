import { splitTrailingSegment } from '../file-path-cursor-tooltip'

const CLASS_SOURCE_EXTENSIONS = new Set([
  'cs',
  'dart',
  'groovy',
  'java',
  'js',
  'jsx',
  'kt',
  'kts',
  'mjs',
  'cjs',
  'php',
  'py',
  'rb',
  'scala',
  'swift',
  'ts',
  'tsx',
  'mts',
  'cts',
  'vb'
])

export function quickOpenFileExtension(path: string): string {
  const { filename } = splitTrailingSegment(path)
  const dot = filename.lastIndexOf('.')
  return dot > 0 ? filename.slice(dot + 1).toLowerCase() : ''
}

export function isQuickOpenClassSource(path: string): boolean {
  return CLASS_SOURCE_EXTENSIONS.has(quickOpenFileExtension(path))
}

export function quickOpenClassName(path: string): string {
  const { filename } = splitTrailingSegment(path)
  return filename.slice(0, filename.lastIndexOf('.'))
}
