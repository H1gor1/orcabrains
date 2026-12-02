export const ORCA_TERMINAL_COMMAND_FINISHED_EVENT = 'orca:terminal-command-finished'

export type TerminalCommandFinishedEventDetail = {
  worktreeId: string
  tabId: string
  paneKey: string
  // OSC 133;D may omit the command's exit code.
  exitCode: number | null
}

declare global {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- WindowEventMap requires declaration merging.
  interface WindowEventMap {
    'orca:terminal-command-finished': CustomEvent<TerminalCommandFinishedEventDetail>
  }
}

// Window events let decoupled consumers observe per-pane OSC completion without accessing terminal internals.
export function dispatchTerminalCommandFinishedEvent(
  worktreeId: string,
  tabId: string,
  paneKey: string,
  exitCode: number | null
): void {
  // Why: unit tests and non-DOM renderer shims may expose only the preload API.
  if (typeof window.dispatchEvent !== 'function') {
    return
  }

  window.dispatchEvent(
    new CustomEvent<TerminalCommandFinishedEventDetail>(ORCA_TERMINAL_COMMAND_FINISHED_EVENT, {
      detail: { worktreeId, tabId, paneKey, exitCode }
    })
  )
}
