import { z } from 'zod'
import { generatedFileSchema, managedServiceName } from './docker-managed-file-schema'
import { actionSchema, databaseSchema } from './docker-profile-operations-schema'

const ident = /^[a-zA-Z_][a-zA-Z0-9_]*$/
const safeSegment = /^(?!\.{1,2}$)(?!\.git$)[a-zA-Z0-9_.-]+$/i
const profileId = /^[a-z0-9][a-z0-9_-]{0,63}$/

const dockerProfileSchema = z.lazy(() => {
  const segment = z
    .string()
    .max(120)
    .regex(safeSegment, 'Expected a workspace file or directory name')
  const path = z
    .string()
    .max(512)
    .refine(
      (value) => value.split('/').every((part) => safeSegment.test(part)),
      'Expected a relative workspace path without traversal'
    )
  const names = z.array(segment).max(32)
  const envKey = z.string().max(128).regex(ident)
  const generatedFile = generatedFileSchema(path, envKey)
  const generatedFiles = z.array(generatedFile).min(1).max(32)
  const ingressValue = z
    .string()
    .max(240)
    .regex(/^(?:\{entryIp\}|https?:\/\/\{entryIp\}(?:\/[a-zA-Z0-9_./-]*)?)$/)
  const ideEnv = z.strictObject({
    template: path,
    required: z.boolean().optional(),
    output: z.string().regex(/^\.[a-zA-Z0-9_.-]+\.orca\.env$/),
    ingress: z.record(envKey, ingressValue).optional(),
    ports: z.record(
      envKey,
      z.strictObject({
        service: z
          .string()
          .max(128)
          .regex(/^[a-zA-Z0-9_.-]+$/),
        target: z.number().int().min(1).max(65535),
        value: z
          .string()
          .max(240)
          .regex(/^(?:[a-zA-Z0-9_:/.-]|\{host\}|\{port\})+$/)
          .optional()
      })
    )
  })
  return z.strictObject({
    $schema: z.literal('urn:orcabrains:docker-profile:1').optional(),
    id: z.string().regex(profileId),
    name: z.string().trim().min(1).max(100),
    version: z.literal(1),
    actions: actionSchema(path, envKey).optional(),
    databases: databaseSchema(envKey, ideEnv, generatedFiles).optional(),
    generatedFiles: z.record(z.string().regex(managedServiceName), generatedFiles).optional(),
    detect: z.array(path).min(1).max(16).optional(),
    manifests: z
      .strictObject({
        order: names.optional(),
        aliases: z.record(segment, names).optional(),
        sharedFromPrimary: names.optional(),
        exclusive: z.array(z.array(segment).min(2).max(12)).max(12).optional()
      })
      .optional(),
    env: z
      .strictObject({
        sources: z.array(path).min(1).max(8),
        composeFile: path,
        ingress: z.record(envKey, ingressValue)
      })
      .optional(),
    hostAddresses: z
      .strictObject({
        literals: z.array(z.ipv4()).max(32).optional(),
        fromEnv: z.array(envKey).max(32).optional(),
        fromUrlEnv: z.array(envKey).max(32).optional(),
        removeAliasesWithoutIngress: z
          .array(
            z
              .string()
              .max(180)
              .regex(/^[a-zA-Z0-9_.-]+=[0-9.]+$/)
          )
          .max(32)
          .optional()
      })
      .optional(),
    readOnlyBindDirs: names.optional(),
    healthCheck: z
      .strictObject({
        file: path,
        urlField: z.string().regex(ident),
        statusField: z.string().regex(ident),
        equals: z.string().max(140),
        intervalMs: z.number().int().min(1).max(60_000),
        timeoutMs: z.number().int().min(1).max(600_000)
      })
      .optional(),
    ideEnv: ideEnv.optional()
  })
})

export type DockerProjectProfile = z.infer<typeof dockerProfileSchema>
export type DockerHealthCheck = NonNullable<DockerProjectProfile['healthCheck']>

export function parseDockerProjectProfile(source: string): DockerProjectProfile {
  try {
    return validateDockerProjectProfile(JSON.parse(source))
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error('Docker profile must contain valid JSON.')
    }
    throw error
  }
}

export function validateDockerProjectProfile(input: unknown): DockerProjectProfile {
  const checked = dockerProfileSchema.safeParse(input)
  if (!checked.success) {
    const details = checked.error.issues.map(
      ({ path, message }) => `${path.join('.') || 'profile'}: ${message}`
    )
    throw new Error(`Invalid Docker profile\n${details.join('\n')}`)
  }
  const { actions, databases } = checked.data
  if (actions && new Set(actions.map(({ id }) => id)).size !== actions.length) {
    throw new Error('Docker action ids must be unique.')
  }
  for (const action of actions ?? []) {
    if (
      action.kind === 'mongoSet' &&
      action.followUp &&
      !actions?.some((item) => item.id === action.followUp && item.kind === 'http')
    ) {
      throw new Error('Docker MongoDB follow-up actions must reference an HTTP action.')
    }
    if (action.kind === 'http' && action.method === 'GET' && action.body !== undefined) {
      throw new Error('Docker HTTP GET actions cannot have a body.')
    }
  }
  if (
    databases &&
    new Set(databases.choices.map(({ id }) => id)).size !== databases.choices.length
  ) {
    throw new Error('Docker database choice ids must be unique.')
  }
  return checked.data
}

export type DockerProfileGeneratedFile = NonNullable<
  DockerProjectProfile['generatedFiles']
>[string][number]
