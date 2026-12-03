import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { normalizeKeybindingPreset } from '../../shared/keybindings/keymap-presets'
import { renameWithWindowsRetry } from '../filesystem/windows-rename-retry'
import { createEmptyDocument, isJsonObject } from './keybinding-file-parser'

export async function writeKeybindingPreset(path: string, preset: unknown): Promise<void> {
  if (preset !== normalizeKeybindingPreset(preset)) {
    throw new Error('Unknown keymap preset.')
  }
  const current = await readFile(path, 'utf8').catch((error: unknown) => {
    if (isJsonObject(error) && error.code === 'ENOENT') {
      return null
    }
    throw error
  })
  const document: unknown = current === null ? createEmptyDocument() : JSON.parse(current)
  if (!isJsonObject(document)) {
    throw new Error('Could not read keybindings file.')
  }
  await mkdir(dirname(path), { recursive: true })
  const temporaryPath = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporaryPath, `${JSON.stringify({ ...document, preset }, null, 2)}\n`, 'utf8')
    await renameWithWindowsRetry(temporaryPath, path)
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => undefined)
  }
}
