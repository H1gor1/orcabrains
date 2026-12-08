import { useEffect, useState } from 'react'
import { Play, RefreshCw, Square } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { resolveServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import { useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { useAppStore } from '@/store'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import type { DockerIsolationStatus } from '../../../../../shared/docker-isolation/docker-isolation-contract'

import { DockerCleanupButton } from './DockerCleanupButton'
import { DockerProfiles } from './DockerProfiles'
import { DockerSeedDialog } from './DockerSeedDialog'

type DockerIsolationBridge = NonNullable<typeof window.api.dockerIsolation>
type DockerOperation = 'refresh' | 'toggle' | 'up' | 'down' | 'cleanup' | 'profile'

function dockerError(error: unknown): string {
  return readIpcErrorDetail(error) ?? String(error)
}

export default function IdeDockerToolWindow(): React.JSX.Element {
  const t = useTranslate()
  const worktree = useActiveWorktree()
  const workspace = useAppStore(
    useShallow((state) =>
      worktree?.path ? resolveServiceWorkspace(state, worktree.id, worktree.path) : null
    )
  )
  const api = window.api.dockerIsolation

  if (!worktree || !workspace || workspace.environmentId || workspace.connectionId || !api) {
    let message = t(
      'ide.dockerIsolation.noWorkspace',
      'Open a workspace to configure Docker isolation.'
    )
    if (worktree) {
      message = !workspace
        ? t('ide.services.unknownHost', 'Could not determine the workspace host.')
        : t(
            'ide.dockerIsolation.localOnly',
            'Docker isolation is available for local desktop workspaces.'
          )
    }
    return <p className="p-3 text-xs text-muted-foreground">{message}</p>
  }

  return (
    <DockerWorkspace
      key={workspace.key}
      api={api}
      worktreeId={workspace.worktreeId}
      worktreePath={workspace.path}
      worktreeLabel={worktree.displayName}
    />
  )
}

function DockerWorkspace({
  api,
  worktreeId,
  worktreePath,
  worktreeLabel
}: {
  api: DockerIsolationBridge
  worktreeId: string
  worktreePath: string
  worktreeLabel: string
}): React.JSX.Element {
  const t = useTranslate()
  const [status, setStatus] = useState<DockerIsolationStatus>()
  const [error, setError] = useState<string>()
  const [operation, setOperation] = useState<DockerOperation | null>('refresh')
  const [selectedFile, setSelectedFile] = useState('')
  const target = { worktreeId, worktreePath }
  const files = [...new Set([...(status?.composeFiles ?? []), ...(status?.activeFiles ?? [])])]
  const file = files.includes(selectedFile) ? selectedFile : files[0]
  const busy = operation !== null

  useEffect(() => {
    const controller = new AbortController()
    void api.get({ worktreeId, worktreePath }).then(
      (result) => {
        if (!controller.signal.aborted) {
          setStatus(result)
          setOperation(null)
        }
      },
      (failure: unknown) => {
        if (!controller.signal.aborted) {
          setError(dockerError(failure))
          setOperation(null)
        }
      }
    )
    return () => controller.abort()
  }, [api, worktreeId, worktreePath])

  useEffect(() => {
    if (status?.health !== 'checking' || operation) {
      return
    }
    const controller = new AbortController()
    let pending = false
    const stopPolling = installWindowVisibilityInterval({
      intervalMs: 3000,
      run() {
        if (pending) {
          return
        }
        pending = true
        void api
          .get({ worktreeId, worktreePath })
          .then((updated) => {
            if (!controller.signal.aborted) {
              setStatus((current) => ({ ...updated, ideEnvError: current?.ideEnvError }))
            }
          })
          .catch(() => undefined)
          .finally(() => {
            pending = false
          })
      }
    })
    return () => {
      controller.abort()
      stopPolling()
    }
  }, [api, worktreeId, worktreePath, status?.health, operation])

  async function apply(
    action: DockerOperation,
    invoke: () => Promise<DockerIsolationStatus>,
    reportInPanel = true
  ): Promise<string | undefined> {
    let message: string | undefined
    setOperation(action)
    setError(undefined)
    try {
      setStatus(await invoke())
    } catch (failure) {
      message = dockerError(failure)
      if (reportInPanel) {
        setError(message)
      }
      if (action !== 'refresh') {
        const refreshed = await api.get(target).catch(() => undefined)
        if (refreshed) {
          setStatus(refreshed)
        }
      }
    }
    setOperation(null)
    return message
  }

  const progress = {
    refresh: t('ide.dockerIsolation.loading', 'Reading Docker environment…'),
    toggle: t('ide.dockerIsolation.updating', 'Updating isolation…'),
    up: t('ide.dockerIsolation.starting', 'Starting Compose…'),
    down: t('ide.dockerIsolation.stopping', 'Stopping Compose…'),
    profile: t('ide.dockerIsolation.profileUpdating', 'Updating Docker profile…'),
    cleanup: t('ide.dockerIsolation.cleaning', 'Removing isolated containers and networks…')
  }

  return (
    <>
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <span className="min-w-0 truncate text-xs text-muted-foreground" title={worktreePath}>
          {worktreeLabel || worktreePath}
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={busy}
              aria-label={t('ide.dockerIsolation.refresh', 'Refresh Docker environment')}
              onClick={() => void apply('refresh', () => api.get(target))}
            >
              <RefreshCw className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {t('ide.dockerIsolation.refresh', 'Refresh Docker environment')}
          </TooltipContent>
        </Tooltip>
      </div>
      <div className="scrollbar-sleek min-h-0 flex-1 space-y-3 overflow-auto p-3">
        {operation && (
          <p role="status" className="text-xs text-muted-foreground">
            {progress[operation]}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs break-words whitespace-pre-wrap text-destructive">
            {error}
          </p>
        )}
        {status && (
          <DockerProfiles
            status={status}
            busy={busy}
            onChange={(action, selection) =>
              void apply('profile', () => api.profile({ ...target, action, selection }))
            }
          />
        )}
        {status?.supported && status.primary ? (
          <>
            <div className="space-y-1">
              <h3 className="text-xs font-medium">
                {t('ide.dockerIsolation.primaryTitle', 'Primary checkout · Shared Docker')}
              </h3>
              <p className="text-xs text-muted-foreground">
                {t(
                  'ide.dockerIsolation.primaryDescription',
                  'Create seeds from your containers here. To start an isolated environment, switch to another worktree.'
                )}
              </p>
            </div>
            <DockerSeedDialog api={api} target={target} disabled={busy} sourceOnly />
            {(status.enabled || status.activeFiles.length > 0) && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {t(
                  'ide.dockerIsolation.primaryExisting',
                  'Previously created isolated environment'
                )}
                <DockerCleanupButton
                  disabled={busy}
                  onCleanup={() => void apply('cleanup', () => api.cleanup(target))}
                />
              </div>
            )}
          </>
        ) : status?.supported ? (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <label className="inline-flex items-center gap-2 text-xs font-medium">
                <Switch
                  size="compact"
                  disabled={busy}
                  checked={status.enabled}
                  onCheckedChange={(enabled) =>
                    void apply('toggle', () => api.setEnabled({ ...target, enabled }))
                  }
                />
                {t('ide.dockerIsolation.enable', 'Enable Docker isolation')}
              </label>
              {status.project && (status.enabled || status.activeFiles.length > 0) && (
                <span className="font-mono text-2xs break-all text-muted-foreground">
                  {status.project}
                </span>
              )}
              {status.running && (
                <Badge variant="secondary">{t('ide.dockerIsolation.running', 'Running')}</Badge>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {file && (status.enabled || status.activeFiles.length > 0) ? (
                <>
                  <Select value={file} onValueChange={setSelectedFile} disabled={busy}>
                    <SelectTrigger
                      size="xs"
                      className="max-w-full"
                      aria-label={t('ide.dockerIsolation.composeFile', 'Compose file')}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper">
                      {files.map((entry) => (
                        <SelectItem key={entry} value={entry}>
                          {entry}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="xs"
                    disabled={busy || !status.enabled || !status.composeFiles.includes(file)}
                    onClick={() =>
                      void apply('up', () => api.run({ ...target, file, action: 'up' }))
                    }
                  >
                    <Play className="size-3" />
                    {t('ide.dockerIsolation.up', 'Start')}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={busy || !status.activeFiles.includes(file)}
                    onClick={() =>
                      void apply('down', () => api.run({ ...target, file, action: 'down' }))
                    }
                  >
                    <Square className="size-3" />
                    {t('ide.dockerIsolation.down', 'Stop')}
                  </Button>
                </>
              ) : status.enabled ? (
                <p className="text-xs text-muted-foreground">
                  {t(
                    'ide.dockerIsolation.noCompose',
                    'No Compose files were found in this workspace.'
                  )}
                </p>
              ) : null}
              {(status.enabled || status.activeFiles.length > 0) && (
                <DockerCleanupButton
                  disabled={busy}
                  onCleanup={() => void apply('cleanup', () => api.cleanup(target))}
                />
              )}
              <DockerSeedDialog
                api={api}
                target={target}
                file={file}
                disabled={busy}
                onStart={
                  status.enabled &&
                  file &&
                  status.composeFiles.includes(file) &&
                  !status.activeFiles.includes(file)
                    ? (seeds) =>
                        apply('up', () => api.run({ ...target, file, action: 'up', seeds }), false)
                    : undefined
                }
              />
            </div>
            {status.usesLoopbackFallback && (
              <p className="text-xs text-muted-foreground">
                {t(
                  'ide.dockerIsolation.loopbackFallback',
                  'Direct container addresses require native Docker on Linux. This environment uses loopback ports.'
                )}
              </p>
            )}
            {status.ingress.length > 0 && (
              <section className="space-y-1.5">
                <h3 className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
                  {t('ide.dockerIsolation.ingress', 'Entry addresses')}
                </h3>
                <ul className="max-w-md divide-y divide-border rounded-md border border-border text-xs">
                  {status.ingress.map(({ service, ip, target, protocol, url }) => (
                    <li
                      className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-2 py-1 font-mono"
                      key={JSON.stringify([service, ip, target, protocol])}
                    >
                      <span className="break-all">
                        {service} · {target}/{protocol}
                      </span>
                      <span className="text-muted-foreground">{url ?? `${ip}:${target}`}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {status.ports.length > 0 && <DockerPublishedPorts status={status} />}
          </>
        ) : status ? (
          <p className="text-xs text-muted-foreground">
            {status.reason ??
              t('ide.dockerIsolation.unavailable', 'Docker isolation is unavailable.')}
          </p>
        ) : null}
      </div>
    </>
  )
}

function DockerPublishedPorts({ status }: { status: DockerIsolationStatus }): React.JSX.Element {
  const t = useTranslate()
  return (
    <section className="space-y-1.5">
      <h3 className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
        {t('ide.dockerIsolation.publishedPorts', 'Published ports')}
      </h3>
      <ul className="max-w-md divide-y divide-border rounded-md border border-border text-xs">
        {status.ports.map(({ service, target, published, protocol }) => (
          <li
            className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-2 py-1 font-mono"
            key={JSON.stringify([service, target, published, protocol])}
          >
            <span className="break-all">
              {service} · {target}/{protocol}
            </span>
            <span className="text-muted-foreground">
              {status.bindIp}:{published}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
