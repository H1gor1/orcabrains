import { join } from 'node:path'
import type { DockerProjectProfile } from './docker-profile-schema'
import { readProfileFile, writeDockerProfileFile } from './docker-profile-files'

export type DatabaseProfile = NonNullable<DockerProjectProfile['databases']>

type DatabaseChoice = DatabaseProfile['choices'][number]

export function databaseProfileConfiguration(choices: DatabaseChoice[]) {
  return {
    env: Object.fromEntries(choices.flatMap(({ env }) => Object.entries(env ?? {}))),
    ideEnv: choices.find((choice) => choice.ideEnv)?.ideEnv
  }
}

export function buildDatabaseCompose(rule: DatabaseProfile, selection: string[], envFile?: string) {
  if (!selection.length || new Set(selection).size !== selection.length) {
    throw new Error('Select at least one database without duplicates.')
  }
  const choices = selection.map((id) => {
    const choice = rule.choices.find((candidate) => candidate.id === id)
    if (!choice) {
      throw new Error(`Unknown database: ${id}.`)
    }
    return choice
  })
  const groups = new Map(choices.map(({ group, id }) => [group, id]))
  if (groups.size !== choices.length) {
    throw new Error('Select only one database from each group.')
  }
  const volumes = new Map<string, null>()
  const services = Object.fromEntries(
    choices.map(({ service, requiresGroup }) => {
      if (requiresGroup && !groups.has(requiresGroup)) {
        throw new Error(`Select a database from ${requiresGroup} with ${service.name}.`)
      }
      const mounts = service.volumes.map(({ name, target }) => {
        const source = name.replace(/\{([a-z][a-z0-9_-]*)\}/g, (_, group: string) => {
          const id = groups.get(group)
          if (!id) {
            throw new Error(`Volume ${name} requires a database from ${group}.`)
          }
          return id
        })
        volumes.set(source, null)
        return { type: 'volume', source, target }
      })
      return [
        service.name,
        {
          image: service.image,
          command: service.command,
          ports: service.ports.map((port) => `${port}:${port}`),
          environment: service.environment,
          env_file: envFile ? [envFile] : undefined,
          volumes: mounts
        }
      ]
    })
  )
  if (Object.keys(services).length !== choices.length) {
    throw new Error('The selected databases use the same Compose service name.')
  }
  const model = {
    services,
    volumes: Object.fromEntries(volumes),
    networks: rule.externalNetwork
      ? { default: { name: rule.externalNetwork, external: true } }
      : undefined
  }
  const generatedFiles = Object.fromEntries(
    choices.flatMap(({ service }) =>
      service.generatedFiles ? [[service.name, service.generatedFiles] as const] : []
    )
  )
  return { model, ...databaseProfileConfiguration(choices), generatedFiles }
}

export function appendDatabaseEnv(
  source: string | undefined,
  values: Record<string, string>
): string {
  return [
    source?.trimEnd() ?? '',
    ...Object.entries(values).map(
      ([key, value]) => `${key}="${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
    ),
    ''
  ].join('\n')
}

export async function readDatabaseSelection(storage: string, profileId: string) {
  const data = await readProfileFile(join(storage, 'database-selection.json'))
  const selection: { profileId: string; ids: string[]; override?: boolean } | undefined = data
    ? JSON.parse(data)
    : undefined
  return selection?.profileId === profileId ? selection : { ids: [], override: false }
}

export async function saveDatabaseSelection(
  storage: string,
  profileId: string,
  ids: string[],
  override = false
): Promise<void> {
  await writeDockerProfileFile(
    join(storage, 'database-selection.json'),
    JSON.stringify({ profileId, ids, override })
  )
}
