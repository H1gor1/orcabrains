import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { execDocker } from '../docker-services/docker-cli'
import type { ComposeModel } from './compose-model'
import { writeDockerProfileFile } from './docker-profile-files'

export async function resolveFileVariables(
  docker: string,
  composeArgs: string[],
  cwd: string,
  directory: string,
  effectiveEnv: string | undefined,
  keys: string[]
): Promise<Record<string, string>> {
  const declared = parseEnv(effectiveEnv ?? '')
  for (const key of keys) {
    if (!Object.hasOwn(declared, key)) {
      throw new Error(
        `Required Docker profile variable ${key} is missing. Define it in the workspace env file.`
      )
    }
  }
  const envFile = join(directory, 'generated-effective.env')
  await writeDockerProfileFile(envFile, effectiveEnv ?? '')
  const reference = '${'
  const environment = Object.fromEntries(keys.map((key) => [key, `${reference}${key}}`]))
  const result = await execDocker(
    docker,
    [...composeArgs, '--env-file', envFile, '-f', '-', 'config', '--format', 'json'],
    {
      cwd,
      input: JSON.stringify({ services: { variables: { image: 'scratch', environment } } }),
      maxOutputBytes: 8 * 1024 * 1024
    }
  )
  if (!result.ok) {
    throw new Error('Could not resolve the effective environment for Docker profile files.')
  }
  const probe: ComposeModel = JSON.parse(result.stdout)
  return Object.fromEntries(
    keys.flatMap((key) => {
      const value = probe.services.variables.environment?.[key]
      return typeof value === 'string' ? [[key, value]] : []
    })
  )
}
