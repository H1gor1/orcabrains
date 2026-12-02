import { findTypeScriptProjectDefinitions } from './typescript-project-definition'
import type { DefinitionRequest, DefinitionWorkerMessage } from './typescript-definition-protocol'

self.addEventListener('message', (event: MessageEvent<DefinitionRequest>) => {
  const port = event.ports[0]
  let cancelled = false
  let receive: ((contents: (string | null)[] | null) => void) | undefined
  port.onmessage = ({ data }: MessageEvent<(string | null)[] | null>) => {
    cancelled = data === null
    receive?.(data)
    receive = undefined
  }
  const readFiles = (fileNames: string[]): Promise<(string | null)[] | null> => {
    if (cancelled) {
      return Promise.resolve(null)
    }
    return new Promise((resolve) => {
      receive = resolve
      port.postMessage({ kind: 'read', fileNames } satisfies DefinitionWorkerMessage)
    })
  }
  void findTypeScriptProjectDefinitions(event.data, readFiles)
    .catch(() => [])
    .then((definitions) => {
      if (!cancelled) {
        port.postMessage({ kind: 'result', definitions } satisfies DefinitionWorkerMessage)
      }
    })
    .finally(() => port.close())
})
