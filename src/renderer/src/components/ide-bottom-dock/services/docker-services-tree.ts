import {
  COMPOSE_SERVICE_NAME_PATTERN,
  type DockerComposeStack,
  type DockerContainerInfo,
  type DockerContainerState,
  type DockerLogsRequest,
  type DockerServicesFocusStackDetail,
  type DockerServicesSnapshot
} from '../../../../../shared/docker-services/docker-services-contract'
import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'

export type ServicesTreeSelection =
  | { kind: 'docker-root' }
  | { kind: 'compose-stack'; project: string }
  | { kind: 'compose-service'; project: string; service: string }
  | { kind: 'container'; containerId: string }
  | { kind: 'containers-folder' }
  | { kind: 'images-folder' }
  | { kind: 'image'; imageId: string }
  | { kind: 'run-root' }
  | { kind: 'run-config'; configId: string }

export type ConsoleLogEntry = {
  id: string
  command?: string
  output: string
  error?: string
  timestamp: number
}

export type LogsEntry = {
  command: string
  output: string
  error?: string
}

export function selectionToKey(selection: ServicesTreeSelection): string {
  switch (selection.kind) {
    case 'docker-root':
      return 'docker-root'
    case 'compose-stack':
      return `compose:${selection.project}`
    case 'compose-service':
      return `service:${selection.project}:${selection.service}`
    case 'container':
      return `container:${selection.containerId}`
    case 'containers-folder':
      return 'containers-folder'
    case 'images-folder':
      return 'images-folder'
    case 'image':
      return `image:${selection.imageId}`
    case 'run-root':
      return 'run-root'
    case 'run-config':
      return `run:${selection.configId}`
  }
}

export function isSameSelection(a: ServicesTreeSelection, b: ServicesTreeSelection): boolean {
  return selectionToKey(a) === selectionToKey(b)
}

export function containerStateDotClass(state: DockerContainerState): string {
  switch (state) {
    case 'running':
      return 'bg-status-success'
    case 'paused':
    case 'restarting':
      return 'bg-status-warning'
    case 'dead':
      return 'bg-destructive'
    case 'created':
    case 'exited':
    case 'unknown':
      return 'bg-muted-foreground/45'
  }
}

export function containerStateLabel(
  state: DockerContainerState,
  t: (key: string, defaultValue: string) => string
): string {
  switch (state) {
    case 'running':
      return t('ide.services.stateRunning', 'Running')
    case 'exited':
      return t('ide.services.stateExited', 'Exited')
    case 'paused':
      return t('ide.services.statePaused', 'Paused')
    case 'restarting':
      return t('ide.services.stateRestarting', 'Restarting')
    case 'created':
      return t('ide.services.stateCreated', 'Created')
    case 'dead':
      return t('ide.services.stateDead', 'Dead')
    case 'unknown':
      return t('ide.services.stateUnknown', 'Unknown')
  }
}

export function buildAllExpandedNodeIds(
  snapshot: DockerServicesSnapshot | null,
  runConfigs: readonly RunConfiguration[]
): Set<string> {
  const next = new Set<string>(['docker', 'containers', 'images'])
  if (runConfigs.length > 0) {
    next.add('run')
  }
  for (const stack of snapshot?.composeStacks ?? []) {
    next.add(`stack:${stack.project}`)
    for (const service of composeServiceNames(stack)) {
      next.add(selectionToKey({ kind: 'compose-service', project: stack.project, service }))
    }
  }
  return next
}

export function findSelectedComposeStack(
  snapshot: DockerServicesSnapshot | null,
  selection: ServicesTreeSelection
): DockerComposeStack | null {
  if ((selection.kind !== 'compose-stack' && selection.kind !== 'compose-service') || !snapshot) {
    return null
  }
  return snapshot.composeStacks.find((stack) => stack.project === selection.project) ?? null
}

export function composeServiceNames(stack: DockerComposeStack): string[] {
  const names = new Set(stack.services)
  for (const container of stack.containers) {
    if (container.composeService) {
      names.add(container.composeService)
    }
  }
  return [...names]
}

export function composeServiceContainers(
  stack: DockerComposeStack,
  service: string
): DockerContainerInfo[] {
  return stack.containers.filter((container) => container.composeService === service)
}

export function findSelectedContainer(
  snapshot: DockerServicesSnapshot | null,
  selection: ServicesTreeSelection
): DockerContainerInfo | null {
  if (selection.kind !== 'container' || !snapshot) {
    return null
  }
  return snapshot.allContainers.find((container) => container.id === selection.containerId) ?? null
}

export function resolveDefaultSelection(
  snapshot: DockerServicesSnapshot,
  current: ServicesTreeSelection
): ServicesTreeSelection {
  if (current.kind === 'compose-stack') {
    if (snapshot.composeStacks.some((stack) => stack.project === current.project)) {
      return current
    }
  } else if (current.kind === 'compose-service') {
    const stack = findSelectedComposeStack(snapshot, current)
    if (stack) {
      return composeServiceNames(stack).includes(current.service)
        ? current
        : { kind: 'compose-stack', project: current.project }
    }
  } else if (current.kind === 'container') {
    if (snapshot.allContainers.some((c) => c.id === current.containerId)) {
      return current
    }
  } else if (current.kind !== 'docker-root') {
    return current
  }

  const firstStack = snapshot.composeStacks[0]
  return firstStack
    ? { kind: 'compose-stack', project: firstStack.project }
    : { kind: 'docker-root' }
}

export function matchesFocusTarget(
  stack: DockerComposeStack,
  detail: DockerServicesFocusStackDetail
): boolean {
  if (detail.project && stack.project === detail.project) {
    return true
  }
  if (!detail.file) {
    return false
  }
  const targetFile = detail.file
  return stack.configFiles.some(
    (file) =>
      file === targetFile || file.endsWith(`/${targetFile}`) || file.endsWith(`\\${targetFile}`)
  )
}

export function readFocusStackDetail(event: Event): DockerServicesFocusStackDetail | null {
  if (!('detail' in event)) {
    return null
  }
  const detail: unknown = event.detail
  if (detail === null || typeof detail !== 'object' || Array.isArray(detail)) {
    return null
  }
  const workspaceKey =
    'workspaceKey' in detail && typeof detail.workspaceKey === 'string'
      ? detail.workspaceKey
      : undefined
  const worktreeId =
    'worktreeId' in detail && typeof detail.worktreeId === 'string' ? detail.worktreeId : undefined
  const project =
    'project' in detail && typeof detail.project === 'string' ? detail.project : undefined
  const file = 'file' in detail && typeof detail.file === 'string' ? detail.file : undefined
  const command =
    'command' in detail && typeof detail.command === 'string' ? detail.command : undefined
  const output = 'output' in detail && typeof detail.output === 'string' ? detail.output : undefined
  return { workspaceKey, worktreeId, project, file, command, output }
}

export function isSelectionLiveRunning(
  snapshot: DockerServicesSnapshot | null,
  selection: ServicesTreeSelection
): boolean {
  if (!snapshot?.available) {
    return false
  }
  const stack = findSelectedComposeStack(snapshot, selection)
  if (stack) {
    return selection.kind === 'compose-service'
      ? COMPOSE_SERVICE_NAME_PATTERN.test(selection.service) &&
          composeServiceContainers(stack, selection.service).some((c) => c.state === 'running')
      : stack.runningCount > 0
  }
  const container = findSelectedContainer(snapshot, selection)
  return container?.state === 'running'
}

export function buildLogsRequestForSelection(
  workspace: ServiceWorkspace,
  snapshot: DockerServicesSnapshot,
  selection: ServicesTreeSelection
): DockerLogsRequest | null {
  const stack = findSelectedComposeStack(snapshot, selection)
  if (stack && stack.totalCount > 0) {
    const scope = {
      worktreeId: workspace.worktreeId,
      worktreePath: workspace.path,
      project: stack.project,
      configFiles: stack.configFiles,
      workingDir: stack.workingDir
    }
    if (selection.kind === 'compose-service') {
      return COMPOSE_SERVICE_NAME_PATTERN.test(selection.service) &&
        composeServiceContainers(stack, selection.service).length > 0
        ? { ...scope, kind: 'compose-service', service: selection.service }
        : null
    }
    return { ...scope, kind: 'compose' }
  }
  const container = findSelectedContainer(snapshot, selection)
  if (container) {
    return {
      kind: 'container',
      worktreeId: workspace.worktreeId,
      worktreePath: workspace.path,
      containerId: container.id
    }
  }
  return null
}
