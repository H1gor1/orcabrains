import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Bug,
  Pause,
  Play,
  RotateCw,
  SlidersHorizontal,
  Square,
  StepForward
} from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { DebugRuntime } from '@/components/ide-debug/DebugSession'
import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import type {
  NodeDebugCommand,
  NodeDebugSnapshot
} from '../../../../../shared/ide-debug/node-debug-contract'

export function IdeDebugToolbar({
  pinnedConfigId,
  pinnedConfig,
  debuggableConfigurations,
  manualRuntime,
  javaAvailable,
  nodeAvailable,
  active,
  paused,
  busy,
  canStart,
  snapshot,
  onSelectConfig,
  onSelectRuntime,
  onStartOrRerun,
  onCommand,
  onEditConfiguration
}: {
  pinnedConfigId: string | null
  pinnedConfig: RunConfiguration | null
  debuggableConfigurations: RunConfiguration[]
  manualRuntime: DebugRuntime
  javaAvailable: boolean
  nodeAvailable: boolean
  active: boolean
  paused: boolean
  busy: boolean
  canStart: boolean
  snapshot: NodeDebugSnapshot | null
  onSelectConfig: (id: string | null) => void
  onSelectRuntime: (runtime: DebugRuntime) => void
  onStartOrRerun: () => void
  onCommand: (command: NodeDebugCommand) => void
  onEditConfiguration: (configId: string) => void
}): React.JSX.Element {
  const t = useTranslate()

  const statusLabel =
    snapshot &&
    {
      starting: t('ide.debug.starting', 'Starting'),
      running: t('ide.debug.running', 'Running'),
      paused: t('ide.debug.paused', 'Paused'),
      stopping: t('ide.debug.stopping', 'Stopping'),
      exited: t('ide.debug.exited', 'Exited'),
      failed: t('ide.debug.failed', 'Failed')
    }[snapshot.status]

  return (
    <div className="flex h-9 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border px-3">
      <Select
        value={pinnedConfigId ?? '__manual__'}
        disabled={active || busy}
        onValueChange={(value) => onSelectConfig(value === '__manual__' ? null : value)}
      >
        <SelectTrigger size="xs" className="w-48 shrink-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__manual__">
            {t('ide.services.manualLaunch', 'Configure manually')}
          </SelectItem>
          {debuggableConfigurations.map((config) => (
            <SelectItem key={config.id} value={config.id}>
              {config.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {!pinnedConfig && javaAvailable && nodeAvailable && (
        <Select
          value={manualRuntime}
          disabled={active || busy}
          onValueChange={(value) => onSelectRuntime(value === 'node' ? 'node' : 'java')}
        >
          <SelectTrigger size="xs" className="w-28 shrink-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="java">{t('ide.debug.java.runtimeName', 'Java')}</SelectItem>
            <SelectItem value="node">{t('ide.debug.nodeRuntimeName', 'Node.js')}</SelectItem>
          </SelectContent>
        </Select>
      )}

      <Button
        type="button"
        size="xs"
        variant={active ? 'outline' : 'default'}
        disabled={active ? busy : !canStart}
        onClick={onStartOrRerun}
      >
        {active ? <RotateCw /> : <Bug />}
        {active ? t('ide.debug.rerun', 'Rerun') : t('ide.debug.start', 'Start Debugging')}
      </Button>

      {active && (
        <>
          <div className="mx-1 h-4 w-px bg-border" />
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={busy || (!paused && snapshot?.status !== 'running')}
            onClick={() => onCommand(paused ? 'resume' : 'pause')}
          >
            {paused ? <Play /> : <Pause />}
            {paused ? t('ide.debug.resume', 'Resume') : t('ide.debug.pause', 'Pause')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={busy || !paused}
            onClick={() => onCommand('stepOver')}
          >
            <StepForward />
            {t('ide.debug.stepOver', 'Step Over')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={busy || !paused}
            onClick={() => onCommand('stepInto')}
          >
            <ArrowDownToLine />
            {t('ide.debug.stepInto', 'Step Into')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={busy || !paused}
            onClick={() => onCommand('stepOut')}
          >
            <ArrowUpFromLine />
            {t('ide.debug.stepOut', 'Step Out')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={busy || snapshot?.status === 'stopping'}
            onClick={() => onCommand('stop')}
          >
            <Square />
            {t('ide.debug.stop', 'Stop')}
          </Button>
        </>
      )}

      {pinnedConfig && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => onEditConfiguration(pinnedConfig.id)}
        >
          <SlidersHorizontal />
          {t('ide.debug.editConfiguration', 'Edit Configuration')}
        </Button>
      )}

      {(busy || snapshot) && (
        <Badge variant="outline" className="ml-auto shrink-0">
          {snapshot
            ? `${statusLabel}${snapshot.exitCode === null ? '' : ` (${snapshot.exitCode})`}`
            : t('ide.debug.starting', 'Starting')}
        </Badge>
      )}
    </div>
  )
}
