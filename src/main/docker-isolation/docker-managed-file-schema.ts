import { z, type ZodString } from 'zod'

export const managedServiceName = /^[a-zA-Z0-9_.-]{1,128}$/

export function generatedFileSchema(path: ZodString, envKey: ZodString) {
  return z
    .strictObject({
      target: z
        .string()
        .max(512)
        .regex(/^\/(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+$/)
        .refine((value) => value.split('/').every((part) => !['.', '..'].includes(part))),
      content: z
        .string()
        .max(64 * 1024)
        .optional(),
      source: path.optional(),
      mode: z
        .enum(['0400', '0444', '0500', '0555', '0600', '0644', '0700', '0755'])
        .default('0400'),
      tokenVariables: z.array(envKey).max(64).optional()
    })
    .refine(
      (value) => (value.content === undefined) !== (value.source === undefined),
      'Set exactly one of content or source'
    )
}
