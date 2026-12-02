import { create } from 'zustand'
import type { NodeDebugBreakpoint } from '../../../../shared/ide-debug/node-debug-contract'

export const EMPTY_NODE_BREAKPOINTS: NodeDebugBreakpoint[] = []

type NodeBreakpointState = {
  byWorkspace: Record<string, NodeDebugBreakpoint[]>
  toggle: (workspace: string, file: string, line: number) => void
}

export const useNodeBreakpoints = create<NodeBreakpointState>((set) => ({
  byWorkspace: {},
  toggle: (workspace, file, line) =>
    set((state) => {
      const points = state.byWorkspace[workspace] ?? EMPTY_NODE_BREAKPOINTS
      const matches = (point: NodeDebugBreakpoint): boolean =>
        point.file === file && point.line === line
      const next = points.some(matches)
        ? points.filter((point) => !matches(point))
        : [...points, { file, line }]
      return { byWorkspace: { ...state.byWorkspace, [workspace]: next } }
    })
}))
