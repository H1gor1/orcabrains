import {
  ArrowDownToLine,
  FileCode,
  List,
  Play,
  RotateCw,
  Scaling,
  Square,
  Trash2
} from 'lucide-react'
import type { useTranslate } from '@/i18n/use-translate'
import {
  COMPOSE_SERVICE_NAME_PATTERN,
  type DockerServicesSnapshot
} from '../../../../../shared/docker-services/docker-services-contract'
import {
  composeServiceContainers,
  findSelectedComposeStack,
  findSelectedContainer,
  type ServicesTreeSelection
} from './docker-services-tree'
import type { DockerWorkspaceAction } from './useDockerServicesActions'

export type DockerSource = { filePath: string; line: number }
export type DockerControl =
  | { kind: 'action'; request: Exclude<DockerWorkspaceAction, { action: 'scale' }> }
  | {
      kind: 'scale'
      request: Omit<Extract<DockerWorkspaceAction, { action: 'scale' }>, 'replicas'>
      replicas: number
    }
  | { kind: 'logs' }
  | { kind: 'source'; source: DockerSource }

export type DockerControlRow = {
  control: DockerControl
  label: string
  icon: typeof Play
  destructive?: boolean
}

export function dockerControls(
  snapshot: DockerServicesSnapshot | null,
  selection: ServicesTreeSelection,
  t: ReturnType<typeof useTranslate>
): DockerControlRow[] {
  if (!snapshot?.available) {
    return []
  }
  const stack = findSelectedComposeStack(snapshot, selection)
  const container = findSelectedContainer(snapshot, selection)
  if (!stack && !container) {
    return []
  }
  const rows: DockerControlRow[] = []
  const add = (
    request: Exclude<DockerWorkspaceAction, { action: 'scale' }>,
    label: string,
    icon: typeof Play,
    destructive = false
  ): void => {
    rows.push({ control: { kind: 'action', request }, label, icon, destructive })
  }

  let hasContainers = false
  if (stack) {
    const scope = {
      project: stack.project,
      configFiles: stack.configFiles,
      workingDir: stack.workingDir
    }
    const hasManifest = !stack.manifestUnavailable && stack.configFiles.length > 0
    if (selection.kind === 'compose-service') {
      const containers = composeServiceContainers(stack, selection.service)
      const running = containers.filter((item) => item.state === 'running').length
      hasContainers = containers.length > 0
      const target = { ...scope, kind: 'compose-service' as const, service: selection.service }
      if (running < containers.length || (!hasContainers && hasManifest)) {
        add(
          { ...target, action: hasContainers ? 'start' : 'up' },
          t('ide.services.start', 'Start'),
          Play
        )
      }
      if (hasContainers) {
        add({ ...target, action: 'restart' }, t('ide.services.restart', 'Restart'), RotateCw)
      }
      if (running > 0) {
        add({ ...target, action: 'stop' }, t('ide.services.stopAction', 'Stop'), Square)
      }
      if (hasManifest && stack.services?.includes(selection.service)) {
        rows.push({
          control: {
            kind: 'scale',
            request: { ...target, action: 'scale' },
            replicas: containers.length
          },
          label: t('ide.services.scale', 'Scale…'),
          icon: Scaling
        })
      }
      if (hasContainers) {
        add({ ...target, action: 'remove' }, t('ide.services.remove', 'Remove'), Trash2, true)
      }
    } else {
      hasContainers = stack.totalCount > 0
      const target = { ...scope, kind: 'compose' as const }
      if (stack.runningCount < stack.totalCount || (!hasContainers && hasManifest)) {
        add(
          { ...target, action: hasContainers ? 'start' : 'up' },
          t('ide.services.start', 'Start'),
          Play
        )
      }
      if (hasContainers) {
        add({ ...target, action: 'restart' }, t('ide.services.restart', 'Restart'), RotateCw)
      }
      if (stack.runningCount > 0) {
        add({ ...target, action: 'stop' }, t('ide.services.stopAction', 'Stop'), Square)
      }
      if (hasManifest) {
        add({ ...target, action: 'down' }, t('ide.services.down', 'Down'), ArrowDownToLine, true)
      }
    }
  } else if (container) {
    hasContainers = true
    const target = { kind: 'container' as const, containerId: container.id }
    if (container.state !== 'running') {
      add({ ...target, action: 'start' }, t('ide.services.start', 'Start'), Play)
    }
    add({ ...target, action: 'restart' }, t('ide.services.restart', 'Restart'), RotateCw)
    if (container.state === 'running') {
      add({ ...target, action: 'stop' }, t('ide.services.stopAction', 'Stop'), Square)
    }
    add({ ...target, action: 'remove' }, t('ide.services.remove', 'Remove'), Trash2, true)
  }

  if (hasContainers) {
    rows.push({
      control: { kind: 'logs' },
      label: t('ide.services.viewLogs', 'View Logs'),
      icon: List
    })
  }
  const sourceStack =
    stack ?? snapshot.composeStacks.find((item) => item.project === container?.composeProject)
  const service =
    selection.kind === 'compose-service' ? selection.service : container?.composeService
  const filePath = sourceStack?.configFiles[0]
  const serviceSources = sourceStack?.serviceSources
  const source =
    !sourceStack?.manifestUnavailable &&
    ((service && serviceSources && Object.hasOwn(serviceSources, service)
      ? serviceSources[service]
      : undefined) ??
      (filePath ? { filePath, line: 1 } : undefined))
  if (source) {
    rows.push({
      control: { kind: 'source', source },
      label: t('ide.services.jumpToSource', 'Jump to Source'),
      icon: FileCode
    })
  }
  return selection.kind === 'compose-service' &&
    !COMPOSE_SERVICE_NAME_PATTERN.test(selection.service)
    ? rows.filter(({ control }) => control.kind === 'source')
    : rows
}
