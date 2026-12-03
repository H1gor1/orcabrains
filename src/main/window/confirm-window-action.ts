import { dialog, type BrowserWindow } from 'electron'

export type WindowActionConfirmationRequest = {
  message: string
  detail?: string
  confirmLabel: string
  cancelLabel: string
  checkboxLabel?: string
}

export function canConfirmInWindow(window: BrowserWindow | null): window is BrowserWindow {
  return !!window && !window.isDestroyed() && window.isVisible() && !window.isMinimized()
}

export async function confirmWindowAction(
  window: BrowserWindow | null,
  request: WindowActionConfirmationRequest,
  signal?: AbortSignal
): Promise<{ answer: 'allowed' | 'cancelled' | 'unavailable'; remember: boolean }> {
  if (!canConfirmInWindow(window) || signal?.aborted) {
    return { answer: 'unavailable', remember: false }
  }
  const { response, checkboxChecked } = await dialog.showMessageBox(window, {
    type: 'question',
    buttons: [request.confirmLabel, request.cancelLabel],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    message: request.message,
    ...(request.detail ? { detail: request.detail } : {}),
    ...(request.checkboxLabel ? { checkboxLabel: request.checkboxLabel } : {}),
    ...(signal ? { signal } : {})
  })
  if (signal?.aborted) {
    return { answer: 'unavailable', remember: false }
  }
  return response === 0
    ? { answer: 'allowed', remember: checkboxChecked }
    : { answer: 'cancelled', remember: false }
}
