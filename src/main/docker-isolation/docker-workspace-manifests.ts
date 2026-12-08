import { join } from 'node:path'
import { readComposeServiceNames } from '../docker-services/compose-discovery'
import {
  buildDatabaseCompose,
  databaseProfileConfiguration,
  readDatabaseSelection
} from './docker-profile-databases'
import type { DockerProjectProfile } from './docker-profile-schema'
import { discoverIsolationManifests } from './workspace-manifests'

export async function workspaceManifests(
  workspace: { root: string; primaryCheckout?: string; profileStorage: string },
  profile?: DockerProjectProfile
) {
  const manifests = await discoverIsolationManifests(
    workspace.root,
    workspace.primaryCheckout,
    profile
  )
  const rule = profile?.databases
  if (!profile || !rule) {
    return { manifests }
  }
  const existing = manifests.find(({ file }) => file === rule.manifest)
  if (existing) {
    const services = new Set(
      (await Promise.all(existing.files.map(readComposeServiceNames))).flatMap(
        (names) => names ?? []
      )
    )
    const choices = rule.choices.filter(({ service }) => services.has(service.name))
    const conflict = new Set(choices.map(({ group }) => group)).size !== choices.length
    return {
      manifests,
      detectedDatabases: {
        manifest: existing.file,
        names: choices.map(({ name }) => name),
        error: conflict
          ? `Database profile options in ${existing.file} conflict. Use one option per group.`
          : undefined
      },
      configuration: !conflict && choices.length ? databaseProfileConfiguration(choices) : undefined
    }
  }
  let selected = await readDatabaseSelection(workspace.profileStorage, profile.id)
  let generated: ReturnType<typeof buildDatabaseCompose> | undefined
  if (selected.length) {
    try {
      generated = buildDatabaseCompose(rule, selected)
    } catch {
      selected = []
    }
  }
  const file = join(workspace.profileStorage, 'generated-databases.yml')
  if (generated) {
    manifests.unshift({ file: rule.manifest, files: [file], cwd: workspace.root })
  }
  return {
    manifests,
    database: {
      selected,
      choices: rule.choices.map(({ id, name, group }) => ({ id, name, group }))
    },
    generated: generated && { file, manifest: rule.manifest, ...generated },
    configuration: generated
  }
}
