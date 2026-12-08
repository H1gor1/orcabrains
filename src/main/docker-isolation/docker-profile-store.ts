import { join } from 'node:path'
import {
  readProfileFile,
  readWorkspaceProfileFile,
  writeDockerProfileFile
} from './docker-profile-files'
import { validateDockerProjectProfile, type DockerProjectProfile } from './docker-profile-schema'

type ProfileChoice = { selection?: string; imported?: DockerProjectProfile[] }

async function readChoice(path: string): Promise<ProfileChoice> {
  const source = await readProfileFile(path)
  if (!source) {
    return {}
  }
  const choice: ProfileChoice = JSON.parse(source)
  return {
    selection: choice.selection,
    imported: choice.imported?.map(validateDockerProjectProfile)
  }
}

export async function loadDockerProfiles(root: string, path: string) {
  const choice = await readChoice(path)
  const options = (choice.imported ?? []).map((profile) => ({
    key: `imported:${profile.id}`,
    profile
  }))
  const selection = choice.selection ?? 'auto'
  let active = options.find(({ key }) => key === selection)
  if (selection === 'auto') {
    for (const option of options) {
      const detected = await Promise.all(
        (option.profile.detect ?? []).map((file) =>
          readWorkspaceProfileFile(root, file).catch(() => undefined)
        )
      )
      if (detected.length && detected.every((file) => file !== undefined)) {
        active = option
        break
      }
    }
  }
  return { active: active?.profile, options, selection }
}

export function profileSettingsPath(storage: string, project: string): string {
  return join(storage, 'profiles', `${project}.json`)
}

const pendingWrites = new Map<string, Promise<void>>()

export async function saveProfileSelection(
  path: string,
  selection: string,
  profile?: DockerProjectProfile
): Promise<void> {
  const pending = pendingWrites.get(path)
  const operation = (pending?.catch(() => undefined) ?? Promise.resolve()).then(async () => {
    const choice = await readChoice(path)
    if (profile) {
      choice.imported = [...(choice.imported ?? []).filter(({ id }) => id !== profile.id), profile]
    }
    await writeDockerProfileFile(path, `${JSON.stringify({ ...choice, selection }, null, 2)}\n`)
  })
  pendingWrites.set(path, operation)
  try {
    await operation
  } finally {
    if (pendingWrites.get(path) === operation) {
      pendingWrites.delete(path)
    }
  }
}
