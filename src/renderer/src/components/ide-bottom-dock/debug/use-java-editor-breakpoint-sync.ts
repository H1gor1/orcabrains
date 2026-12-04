import { useEffect } from 'react'
import { EMPTY_NODE_BREAKPOINTS, useNodeBreakpoints } from '@/components/ide-debug/node-breakpoints'
import { BREAKPOINT_EXTENSIONS, formatDebugError } from './debug-session-launch'

export function useJavaEditorBreakpointSync(
  worktreeId: string,
  active: boolean,
  onError: (message: string) => void
): void {
  useEffect(() => {
    const api = window.api.javaDebug
    if (!active || !api) {
      return
    }
    let disposed = false
    const sync = (): void => {
      const points = useNodeBreakpoints.getState().byWorkspace[worktreeId] ?? EMPTY_NODE_BREAKPOINTS
      void api
        .setBreakpoints(
          worktreeId,
          points.filter(({ file }) => BREAKPOINT_EXTENSIONS.java.test(file))
        )
        .catch((error) => {
          if (!disposed) {
            onError(formatDebugError(error))
          }
        })
    }
    const unsubscribe = useNodeBreakpoints.subscribe((state, previous) => {
      if (state.byWorkspace[worktreeId] !== previous.byWorkspace[worktreeId]) {
        sync()
      }
    })
    sync()
    return () => {
      disposed = true
      unsubscribe()
    }
  }, [active, onError, worktreeId])
}
