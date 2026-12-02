import type { CancellationToken } from 'monaco-editor'
import TypeScriptDefinitionWorker from './typescript-project-definition.worker?worker'
import type {
  DefinitionRequest,
  DefinitionWorkerMessage,
  ProjectDefinition
} from './typescript-definition-protocol'

const WORKER_IDLE_MS = 60_000
const REQUEST_TIMEOUT_MS = 10_000
let worker: Worker | undefined
let idleTimer: ReturnType<typeof setTimeout> | undefined
let requests = 0

export function requestTypeScriptDefinitions(
  request: DefinitionRequest,
  readFiles: (paths: string[], isCurrent: () => boolean) => Promise<(string | null)[]>,
  token: CancellationToken
): Promise<ProjectDefinition[]> {
  if (token.isCancellationRequested) {
    return Promise.resolve([])
  }
  const activeWorker = (worker ??= new TypeScriptDefinitionWorker())
  clearTimeout(idleTimer)
  requests++
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel()
    let settled = false
    const isCurrent = (): boolean => !settled && !token.isCancellationRequested
    const finish = (result: ProjectDefinition[]): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timeout)
      subscription.dispose()
      activeWorker.removeEventListener('error', fail)
      port1.postMessage(null)
      port1.close()
      if (--requests === 0) {
        idleTimer = setTimeout(() => {
          worker?.terminate()
          worker = undefined
        }, WORKER_IDLE_MS)
      }
      resolve(result)
    }
    const fail = (): void => finish([])
    const subscription = token.onCancellationRequested(fail)
    const timeout = setTimeout(fail, REQUEST_TIMEOUT_MS)
    activeWorker.addEventListener('error', fail)
    port1.onmessage = async ({ data }: MessageEvent<DefinitionWorkerMessage>) => {
      if (data.kind === 'result') {
        finish(isCurrent() ? data.definitions : [])
        return
      }
      try {
        const contents = await readFiles(data.fileNames, isCurrent)
        if (isCurrent()) {
          port1.postMessage(contents)
        }
      } catch {
        fail()
      }
    }
    try {
      activeWorker.postMessage(request, [port2])
    } catch {
      port2.close()
      fail()
    }
  })
}
