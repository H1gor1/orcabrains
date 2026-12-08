import { isIPv4 } from 'node:net'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { isMap, isScalar, isSeq, parseDocument, visit } from 'yaml'
import { appendDatabaseEnv } from './docker-profile-databases'
import type { ComposeService } from './compose-model'
import { readProfileFile, readWorkspaceProfileFile } from './docker-profile-files'
import type { DockerProjectProfile } from './docker-profile-schema'

export type ComposeProfileInputs = {
  profile: DockerProjectProfile
  source?: string
  hostAddresses: string[]
}

export async function readComposeProfileInputs(
  root: string,
  profile: DockerProjectProfile,
  databaseEnv?: Record<string, string>
): Promise<ComposeProfileInputs> {
  const sources = [
    ...new Set([...(profile.env?.sources ?? []), ...(profile.env ? [profile.env.composeFile] : [])])
  ]
  const files = await Promise.all(sources.map((file) => readWorkspaceProfileFile(root, file)))
  const base = files.find((file) => file !== undefined)
  return {
    profile,
    source:
      databaseEnv && Object.keys(databaseEnv).length ? appendDatabaseEnv(base, databaseEnv) : base,
    hostAddresses: profileHosts(
      profile,
      files.flatMap((file) => (file === undefined ? [] : [parseEnv(file)]))
    )
  }
}

export function profileHosts(
  profile: DockerProjectProfile,
  environments: Record<string, string | null | undefined>[]
): string[] {
  const rules = profile.hostAddresses
  return [
    ...new Set([
      ...(rules?.literals ?? []),
      ...environments
        .flatMap((env) => [
          ...(rules?.fromEnv ?? []).map((key) => env[key]),
          ...(rules?.fromUrlEnv ?? []).map((key) => URL.parse(env[key] ?? '')?.hostname)
        ])
        .filter((entry): entry is string => typeof entry === 'string' && isIPv4(entry))
    ])
  ]
}

export function renderIngressEnv(
  values: Record<string, string>,
  address: string
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, value.replaceAll('{entryIp}', address)])
  )
}

export function applyProfileEnv(
  service: ComposeService,
  profile: DockerProjectProfile,
  address: string
): void {
  const environment = service.environment
  if (!environment || !profile.env) {
    return
  }
  const values = renderIngressEnv(profile.env.ingress, address)
  if (Object.keys(values).some((key) => Object.hasOwn(environment, key))) {
    Object.assign(environment, values)
  }
}

export function renderEffectiveEnv(
  inputs: ComposeProfileInputs,
  address?: string
): string | undefined {
  if (inputs.source === undefined) {
    return undefined
  }
  if (!address || !inputs.profile.env) {
    return inputs.source
  }
  const effective = renderIngressEnv(inputs.profile.env.ingress, address)
  return `${inputs.source.trimEnd()}\n${Object.entries(effective)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')}\n`
}

export async function remapComposeEnvFile(
  manifest: string,
  cwd: string,
  configuredFile: string,
  sourcePath: string
): Promise<string> {
  const raw = await readProfileFile(manifest, 8 * 1024 * 1024)
  const document = parseDocument(raw ?? '')
  if (document.errors.length) {
    throw new Error(`Invalid YAML in ${manifest}: ${document.errors[0].message}`)
  }
  const destination = resolve(cwd, configuredFile)
  visit(document, {
    Pair(_key, pair) {
      if (!isScalar(pair.key) || pair.key.value !== 'env_file') {
        return
      }
      for (const entry of isSeq(pair.value) ? pair.value.items : [pair.value]) {
        const path = isMap(entry) ? entry.get('path', true) : entry
        if (
          isScalar(path) &&
          typeof path.value === 'string' &&
          resolve(cwd, path.value) === destination
        ) {
          path.value = sourcePath
        }
      }
    }
  })
  return document.toString()
}
