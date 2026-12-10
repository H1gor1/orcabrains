import { join } from 'node:path'
import { readComposeServices } from '../docker-services/compose-discovery'
import {
  buildDatabaseCompose,
  databaseProfileConfiguration,
  readDatabaseSelection
} from './docker-profile-databases'
import { detectDatabaseChoices } from './docker-profile-detection'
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
  const preference = await readDatabaseSelection(workspace.profileStorage, profile.id)
  let selected = !existing || preference.override ? preference.ids : []
  let generated: ReturnType<typeof buildDatabaseCompose> | undefined
  if (selected.length) {
    try {
      generated = buildDatabaseCompose(rule, selected, profile.env?.composeFile)
    } catch {
      selected = []
    }
  }
  const database = {
    selected,
    manifest: rule.manifest,
    projectFile: existing?.file,
    override: !!(generated && preference.override),
    choices: rule.choices.map(({ id, name, group, requiresGroup }) => ({
      id,
      name,
      group,
      requiresGroup
    }))
  }
  if (existing && !generated) {
    const services = (await Promise.all(existing.files.map(readComposeServices))).flatMap(
      (entries) => entries ?? []
    )
    const choices = detectDatabaseChoices(rule.choices, services, profile.ideEnv)
    const conflict = new Set(choices.map(({ group }) => group)).size !== choices.length
    return {
      manifests,
      database: { ...database, selected: conflict ? [] : choices.map(({ id }) => id) },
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
  const file = join(workspace.profileStorage, 'generated-databases.yml')
  if (generated) {
    const manifest = { file: rule.manifest, files: [file], cwd: workspace.root }
    if (existing) {
      manifests.splice(manifests.indexOf(existing), 1, manifest)
    } else {
      manifests.unshift(manifest)
    }
  }
  return {
    manifests,
    database,
    generated: generated && {
      file,
      manifest: rule.manifest,
      projectKey: database.override
        ? JSON.stringify([rule.manifest, profile.id, selected.toSorted()])
        : rule.manifest,
      ...generated
    },
    configuration: generated
  }
}
