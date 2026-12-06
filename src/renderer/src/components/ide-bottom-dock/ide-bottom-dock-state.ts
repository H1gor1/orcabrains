import { create } from 'zustand'
import type { DebugRuntime } from '@/components/ide-debug/DebugSession'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { formatKeybinding, formatKeybindingList } from '../../../../shared/keybindings/formatting'

export type BottomDockTab = 'services' | 'debug' | 'docker' | 'maven' | 'database'

export type PendingDebugRequest = {
  nonce: number
  configurationId: string | null
  runtime: DebugRuntime
  autoStart: boolean
}

export type ActiveDebugSessionInfo = {
  runtime: DebugRuntime
  configurationId: string | null
  status: 'starting' | 'running' | 'paused' | 'stopping'
  executionLocation?: { file: string; line: number }
}

type PersistedBottomDockState = {
  open: boolean
  activeTab: BottomDockTab
  height: number
}

const STORAGE_KEY = 'orca.ide.bottom-dock.v1'
const DEFAULT_HEIGHT = 280
const MIN_HEIGHT = 160
const MAX_HEIGHT = 640

export function clampBottomDockHeight(height: number): number {
  if (!Number.isFinite(height)) {
    return DEFAULT_HEIGHT
  }
  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(height)))
}

function readPersistedState(): PersistedBottomDockState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return { open: false, activeTab: 'services', height: DEFAULT_HEIGHT }
    }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { open: false, activeTab: 'services', height: DEFAULT_HEIGHT }
    }
    const open = 'open' in parsed ? parsed.open === true : false
    const tab = 'activeTab' in parsed ? parsed.activeTab : undefined
    const activeTab =
      tab === 'database' || tab === 'maven' || tab === 'debug' || tab === 'docker'
        ? tab
        : 'services'
    const height =
      'height' in parsed && typeof parsed.height === 'number'
        ? clampBottomDockHeight(parsed.height)
        : DEFAULT_HEIGHT
    return { open, activeTab, height }
  } catch {
    return { open: false, activeTab: 'services', height: DEFAULT_HEIGHT }
  }
}

function writePersistedState(state: PersistedBottomDockState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore storage quota errors so dock toggles stay responsive.
  }
}

let nextDebugRequestNonce = 1

type IdeBottomDockStore = PersistedBottomDockState & {
  pendingDebugRequest: PendingDebugRequest | null
  activeDebugByWorktree: Record<string, ActiveDebugSessionInfo | null>
  openTab: (tab: BottomDockTab) => void
  toggleTab: (tab: BottomDockTab) => void
  close: () => void
  setHeight: (height: number) => void
  requestDebugConfiguration: (
    configurationId: string | null,
    runtime: DebugRuntime,
    autoStart?: boolean
  ) => void
  clearPendingDebugRequest: (nonce: number) => void
  setActiveDebugSession: (worktreeId: string, info: ActiveDebugSessionInfo | null) => void
}

const initialPersisted = readPersistedState()

export const useIdeBottomDockStore = create<IdeBottomDockStore>((set, get) => ({
  ...initialPersisted,
  pendingDebugRequest: null,
  activeDebugByWorktree: {},
  openTab: (tab) => {
    const next: PersistedBottomDockState = {
      open: true,
      activeTab: tab,
      height: get().height
    }
    writePersistedState(next)
    set(next)
  },
  toggleTab: (tab) => {
    const current = get()
    const nextOpen = !(current.open && current.activeTab === tab)
    const next: PersistedBottomDockState = {
      open: nextOpen,
      activeTab: tab,
      height: current.height
    }
    writePersistedState(next)
    set(next)
  },
  close: () => {
    const current = get()
    if (!current.open) {
      return
    }
    const next: PersistedBottomDockState = {
      open: false,
      activeTab: current.activeTab,
      height: current.height
    }
    writePersistedState(next)
    set(next)
  },
  setHeight: (height) => {
    const clamped = clampBottomDockHeight(height)
    const current = get()
    if (clamped === current.height) {
      return
    }
    const next: PersistedBottomDockState = {
      open: current.open,
      activeTab: current.activeTab,
      height: clamped
    }
    writePersistedState(next)
    set({ height: clamped })
  },
  requestDebugConfiguration: (configurationId, runtime, autoStart = true) => {
    const nonce = nextDebugRequestNonce++
    const next: PersistedBottomDockState = {
      open: true,
      activeTab: 'debug',
      height: get().height
    }
    writePersistedState(next)
    set({
      ...next,
      pendingDebugRequest: { nonce, configurationId, runtime, autoStart }
    })
  },
  clearPendingDebugRequest: (nonce) => {
    set((state) =>
      state.pendingDebugRequest?.nonce === nonce ? { pendingDebugRequest: null } : state
    )
  },
  setActiveDebugSession: (worktreeId, info) => {
    set((state) => {
      const current = state.activeDebugByWorktree[worktreeId] ?? null
      if (
        current?.runtime === info?.runtime &&
        current?.configurationId === info?.configurationId &&
        current?.status === info?.status &&
        current?.executionLocation?.file === info?.executionLocation?.file &&
        current?.executionLocation?.line === info?.executionLocation?.line
      ) {
        return state
      }
      return {
        activeDebugByWorktree: {
          ...state.activeDebugByWorktree,
          [worktreeId]: info
        }
      }
    })
  }
}))

export function getBottomDockShortcutKeys(tab: 'services' | 'debug'): string[] {
  const binding = tab === 'services' ? 'Alt+8' : 'Alt+5'
  return formatKeybinding(binding, getShortcutPlatform())
}

export function getBottomDockShortcutLabel(tab: 'services' | 'debug'): string {
  const binding = tab === 'services' ? 'Alt+8' : 'Alt+5'
  return formatKeybindingList([binding], getShortcutPlatform())
}
