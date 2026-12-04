import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import type { PluginHostListEntry } from '../../../../../shared/plugins/plugin-list-entry'
import type { PluginHostLogLine } from '../../../../../preload/api/plugins/plugin-host-api'
import { useTranslate } from '@/i18n/use-translate'

export type PluginLogsState = {
  loading: boolean
  lines?: PluginHostLogLine[]
  error?: string
}

export function usePluginLogs(
  mounted: boolean,
  mountedRef: MutableRefObject<boolean>,
  plugins: readonly PluginHostListEntry[]
): {
  logsByPlugin: Readonly<Record<string, PluginLogsState>>
  showLogs: (pluginKey: string) => Promise<void>
} {
  const t = useTranslate()
  const [logsByPlugin, setLogsByPlugin] = useState<Record<string, PluginLogsState>>({})
  const nextRequestRef = useRef(0)
  const requestsRef = useRef<Record<string, number>>({})

  useEffect(() => {
    if (!mounted) {
      setLogsByPlugin({})
      requestsRef.current = {}
      return
    }
    const installedKeys = new Set(plugins.map((plugin) => plugin.pluginKey))
    setLogsByPlugin((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([pluginKey]) => installedKeys.has(pluginKey))
      )
    )
    for (const pluginKey of Object.keys(requestsRef.current)) {
      if (!installedKeys.has(pluginKey)) {
        delete requestsRef.current[pluginKey]
      }
    }
  }, [mounted, plugins])

  const showLogs = useCallback(
    async (pluginKey: string) => {
      const requestId = ++nextRequestRef.current
      requestsRef.current[pluginKey] = requestId
      setLogsByPlugin((current) =>
        current[pluginKey] ? current : { ...current, [pluginKey]: { loading: true } }
      )
      try {
        const lines = await window.api.plugins.getLogs({ pluginKey })
        if (mountedRef.current && requestsRef.current[pluginKey] === requestId) {
          setLogsByPlugin((current) => ({
            ...current,
            [pluginKey]: { loading: false, lines }
          }))
        }
      } catch {
        if (mountedRef.current && requestsRef.current[pluginKey] === requestId) {
          setLogsByPlugin((current) => {
            if (current[pluginKey]?.lines) {
              return current
            }
            return {
              ...current,
              [pluginKey]: {
                loading: false,
                error: t(
                  'auto.components.settings.PluginsSettingsSection.logsFailed',
                  'Could not load plugin logs.'
                )
              }
            }
          })
        }
      }
    },
    [mountedRef, t]
  )

  return { logsByPlugin, showLogs }
}
