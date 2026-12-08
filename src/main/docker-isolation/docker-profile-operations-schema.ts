import type { ZodString } from 'zod'
import { z } from 'zod'

export function actionSchema(path: ZodString, envKey: ZodString) {
  const key = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/)
  const target = {
    id: key,
    name: z.string().trim().min(1).max(100),
    service: z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/),
    target: port()
  }
  const field = z
    .string()
    .max(240)
    .regex(/^[a-zA-Z0-9_-]+(?:\.(?:[a-zA-Z0-9_-]+|\$|\{key\}))*$/)
  return z
    .array(
      z.discriminatedUnion('kind', [
        z.strictObject({
          ...target,
          kind: z.literal('http'),
          method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
          path: z
            .string()
            .max(1024)
            .regex(/^\/(?!\/)[a-zA-Z0-9_.~/%?=&+-]*$/),
          headers: z
            .partialRecord(
              z.enum(['accept', 'content-type', 'content-language', 'prefer']),
              z
                .string()
                .max(240)
                .regex(/^[\x20-\x7e]+$/)
            )
            .optional(),
          body: z.string().max(16_384).optional()
        }),
        z.strictObject({
          ...target,
          kind: z.literal('mongoSet'),
          source: path,
          key: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/),
          database: z.string().regex(/^[a-zA-Z0-9_-]{1,63}$/),
          auth: z
            .strictObject({
              username: envKey,
              password: envKey,
              database: z.string().regex(/^[a-zA-Z0-9_-]{1,63}$/)
            })
            .optional(),
          updates: z
            .array(
              z
                .strictObject({
                  collection: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
                  matchKey: field.optional(),
                  set: z.record(field, z.string().max(1024))
                })
                .refine(
                  ({ set, matchKey }) =>
                    Object.keys(set).length > 0 &&
                    (!matchKey || !/[${}]/.test(matchKey)) &&
                    Object.keys(set).every((name) => !!matchKey || !name.split('.').includes('$')),
                  'Mongo updates need fields, and a positional field requires a matchKey'
                )
            )
            .min(1)
            .max(8),
          followUp: key.optional()
        })
      ])
    )
    .max(16)
}

function port() {
  return z.number().int().min(1).max(65535)
}

export function databaseSchema<T extends z.ZodType, F extends z.ZodType>(
  envKey: ZodString,
  ideEnv: T,
  generatedFiles: F
) {
  const overlayKey = envKey.refine(
    (name) => !/^(?:COMPOSE_|DOCKER_)/i.test(name),
    'Use a service environment variable'
  )
  const id = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/)
  const value = z
    .string()
    .max(1024)
    .regex(/^[^\r\n\0]*$/)
  return z.strictObject({
    manifest: z.string().regex(/^[a-zA-Z0-9_-]+\.ya?ml$/),
    externalNetwork: z
      .string()
      .regex(/^[a-zA-Z0-9_.-]{1,100}$/)
      .optional(),
    choices: z
      .array(
        z.strictObject({
          id,
          name: z.string().trim().min(1).max(100),
          group: id,
          requiresGroup: id.optional(),
          env: z.record(overlayKey, value).optional(),
          ideEnv: ideEnv.optional(),
          service: z.strictObject({
            name: id,
            image: z
              .string()
              .max(255)
              .regex(/^[a-zA-Z0-9_.:/@-]+$/),
            command: z.array(value).max(32).optional(),
            generatedFiles: generatedFiles.optional(),
            ports: z.array(port().min(1024)).min(1).max(16),
            environment: z.record(envKey, value).optional(),
            volumes: z
              .array(
                z.strictObject({
                  name: z.string().regex(/^[a-zA-Z0-9_-]+(?:\{[a-z][a-z0-9_-]*\}[a-zA-Z0-9_-]*)?$/),
                  target: z.string().regex(/^\/[a-zA-Z0-9_/-]+$/)
                })
              )
              .max(16)
          })
        })
      )
      .min(1)
      .max(24)
  })
}
