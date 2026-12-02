import { z } from 'zod'

export const inspectorReplySchema = z.lazy(() =>
  z.object({
    id: z.int(),
    result: z.unknown().optional(),
    error: z.object({ message: z.string() }).optional()
  })
)

export const inspectorEventSchema = z.lazy(() =>
  z.discriminatedUnion('method', [
    z.object({
      method: z.literal('Debugger.scriptParsed'),
      params: z.object({ scriptId: z.string(), url: z.string() })
    }),
    z.object({
      method: z.literal('Debugger.paused'),
      params: z.object({
        callFrames: z.array(
          z.object({
            callFrameId: z.string(),
            functionName: z.string(),
            location: z.object({
              scriptId: z.string(),
              lineNumber: z.int(),
              columnNumber: z.int().optional()
            }),
            scopeChain: z.array(
              z.object({ type: z.string(), object: z.object({ objectId: z.string().optional() }) })
            )
          })
        )
      })
    }),
    z.object({ method: z.literal('Debugger.resumed') }),
    z.object({
      method: z.literal('Runtime.executionContextCreated'),
      params: z.object({
        context: z.object({
          id: z.int(),
          auxData: z.object({ isDefault: z.boolean().optional() }).optional()
        })
      })
    }),
    z.object({
      method: z.literal('Runtime.executionContextDestroyed'),
      params: z.object({ executionContextId: z.int() })
    })
  ])
)

export const inspectorPropertiesSchema = z.lazy(() =>
  z.object({
    result: z.array(
      z.object({
        name: z.string(),
        value: z
          .object({ description: z.string().optional(), value: z.unknown().optional() })
          .optional(),
        get: z.unknown().optional()
      })
    )
  })
)

export type InspectorEvent = z.infer<typeof inspectorEventSchema>
export type InspectorFrame = Extract<
  InspectorEvent,
  { method: 'Debugger.paused' }
>['params']['callFrames'][number]

export type InspectorRequest =
  | {
      method:
        | 'Runtime.enable'
        | 'Runtime.runIfWaitingForDebugger'
        | 'Debugger.enable'
        | 'Debugger.pause'
        | 'Debugger.resume'
        | 'Debugger.stepOver'
        | 'Debugger.stepInto'
        | 'Debugger.stepOut'
    }
  | { method: 'Debugger.setBreakpointByUrl'; params: { url: string; lineNumber: number } }
  | {
      method: 'Runtime.getProperties'
      params: { objectId: string; ownProperties: boolean; generatePreview: boolean }
    }
