import type { BrowserWindow } from 'electron'
import { translateMain } from '../../i18n/main-i18n'
import { confirmWindowAction } from '../../window/confirm-window-action'
import type { PluginActionConfirmation } from './plugin-confirmation-subject'

export type { PluginActionConfirmation }
export { canConfirmInWindow } from '../../window/confirm-window-action'

export type PluginActionConfirmationRequest = {
  /** One line that names the plugin and what it wants to do. */
  message: string
  detail?: string
  /** The button that allows it; Cancel is the default. */
  confirmLabel: string
  cancelLabel?: string
  /** An "always allow" choice; its state comes back as `remember`. */
  checkboxLabel?: string
}

/**
 * Orca asks the person before a plugin acts on their behalf; where nobody can see the question,
 * nobody is asked and the answer is `unavailable`.
 */
export async function confirmPluginAction(
  window: BrowserWindow | null,
  request: PluginActionConfirmationRequest,
  /** Closes the question, unanswered, once whoever asked it is gone. */
  signal?: AbortSignal
): Promise<{ answer: PluginActionConfirmation; remember: boolean }> {
  return confirmWindowAction(
    window,
    {
      ...request,
      cancelLabel:
        request.cancelLabel ?? translateMain('plugins.actionConfirmation.cancel', 'Cancel')
    },
    signal
  )
}
