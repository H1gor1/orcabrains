export type DockerContainerState =
  | 'running'
  | 'exited'
  | 'paused'
  | 'restarting'
  | 'created'
  | 'dead'
  | 'unknown'

export type DockerContainerInfo = {
  id: string
  shortId: string
  name: string
  image: string
  state: DockerContainerState
  status: string
  ports: string
  composeProject?: string
  composeService?: string
  composeConfigFiles?: string
}

export type DockerComposeStack = {
  project: string
  name: string
  configFiles: string[]
  workingDir?: string
  source: 'running' | 'workspace' | 'both'
  runningCount: number
  totalCount: number
  containers: DockerContainerInfo[]
  services?: string[]
  serviceSources?: Record<string, { filePath: string; line: number }>
  manifestUnavailable?: boolean
}

export type DockerImageInfo = {
  id: string
  repository: string
  tag: string
  size: string
  createdSince: string
}

export type DockerServicesSnapshot = {
  available: boolean
  dockerVersion?: string
  composeVersion?: string
  error?: string
  composeStacks: DockerComposeStack[]
  standaloneContainers: DockerContainerInfo[]
  allContainers: DockerContainerInfo[]
  images: DockerImageInfo[]
}

export type DockerComposeAction = 'up' | 'start' | 'restart' | 'stop' | 'down'

export type DockerContainerAction = 'start' | 'stop' | 'restart' | 'remove'

export type DockerComposeServiceAction = DockerContainerAction | 'up' | 'scale'

export const COMPOSE_SERVICE_NAME_PATTERN = /^[A-Za-z0-9_.-]+$/

type DockerComposeServiceTarget = {
  kind: 'compose-service'
  worktreeId: string
  worktreePath: string
  project: string
  configFiles: string[]
  workingDir?: string
  service: string
}

export type DockerActionRequest =
  | {
      kind: 'compose'
      worktreeId: string
      worktreePath: string
      action: DockerComposeAction
      project: string
      configFiles: string[]
      workingDir?: string
    }
  | {
      kind: 'container'
      worktreeId: string
      worktreePath: string
      action: DockerContainerAction
      containerId: string
    }
  | (DockerComposeServiceTarget &
      (
        | { action: Exclude<DockerComposeServiceAction, 'scale'> }
        | { action: 'scale'; replicas: number }
      ))

export type DockerActionResult = {
  ok: boolean
  command: string
  output: string
  exitCode: number | null
  error?: string
}

export type DockerLogsRequest =
  | {
      kind: 'compose'
      worktreeId: string
      worktreePath: string
      project: string
      configFiles: string[]
      workingDir?: string
      tail?: number
    }
  | (DockerComposeServiceTarget & { tail?: number })
  | {
      kind: 'container'
      worktreeId: string
      worktreePath: string
      containerId: string
      tail?: number
    }

export type DockerLogsResult = {
  ok: boolean
  command: string
  output: string
  error?: string
}

export type DockerServicesInspectRequest = {
  worktreeId: string
  worktreePath: string
}

export type DockerServicesApi = {
  inspect(request: DockerServicesInspectRequest): Promise<DockerServicesSnapshot>
  runAction(request: DockerActionRequest): Promise<DockerActionResult>
  readLogs(request: DockerLogsRequest): Promise<DockerLogsResult>
}

export const DOCKER_SERVICES_FOCUS_STACK_EVENT = 'orca:docker-services:focus-stack'

export type DockerServicesFocusStackDetail = {
  workspaceKey?: string
  worktreeId?: string
  project?: string
  file?: string
  command?: string
  output?: string
}
