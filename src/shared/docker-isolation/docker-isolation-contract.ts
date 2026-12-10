export type DockerIsolationTarget = {
  worktreeId: string
  worktreePath: string
}

export type DockerIsolationPort = {
  service: string
  target: number
  published: number
  protocol: string
}

export type DockerIsolationIngress = {
  service: string
  ip: string
  target: number
  protocol: string
  url?: string
}

export type DockerSeedSource = {
  id: string
  name: string
  image: string
  service?: string
  primary: boolean
  running: boolean
  mounts: { name: string; target: string; anonymous?: boolean }[]
}

export type DockerVolumeSeed = {
  id: string
  name: string
  image: string
  createdAt: number
  targets: string[]
}

export type DockerSeedSelection = { id: string; service?: string }

export type DockerSeedCatalog = {
  sources: DockerSeedSource[]
  seeds: DockerVolumeSeed[]
}

export type DockerIsolationHealth = 'checking' | 'up' | 'timeout' | 'unavailable'

export type DockerIsolationStatus = {
  primary: boolean
  enabled: boolean
  supported: boolean
  reason?: string
  project: string | null
  bindIp: string | null
  running: boolean
  composeFiles: string[]
  activeFiles: string[]
  profiles: { key: string; name: string }[]
  profileSelection: string
  activeProfile?: string
  profileActions: { id: string; name: string; available: boolean }[]
  detectedDatabases?: { manifest: string; names: string[]; error?: string }
  databases?: {
    selected: string[]
    manifest: string
    projectFile?: string
    override: boolean
    choices: { id: string; name: string; group: string; requiresGroup?: string }[]
  }
  health?: DockerIsolationHealth
  ideEnv?: string
  ideEnvError?: string
  ports: DockerIsolationPort[]
  ingress: DockerIsolationIngress[]
  usesLoopbackFallback: boolean
}

export type DockerIsolationApi = {
  get(target: DockerIsolationTarget): Promise<DockerIsolationStatus>
  setEnabled(target: DockerIsolationTarget & { enabled: boolean }): Promise<DockerIsolationStatus>
  profile(
    request: DockerIsolationTarget & {
      action: 'select' | 'import' | 'export' | 'restore'
      selection?: string
    }
  ): Promise<DockerIsolationStatus>
  action(request: DockerIsolationTarget & { id: string }): Promise<DockerIsolationStatus>
  databases(request: DockerIsolationTarget & { ids: string[] }): Promise<DockerIsolationStatus>
  run(
    target: DockerIsolationTarget & {
      file: string
      action: 'up' | 'down'
      seeds?: DockerSeedSelection[]
    }
  ): Promise<DockerIsolationStatus>
  listSeeds(target: DockerIsolationTarget): Promise<DockerSeedCatalog>
  generateSeed(
    target: DockerIsolationTarget & {
      containerId: string
      targets: string[]
      expectedRunning: boolean
    }
  ): Promise<DockerVolumeSeed>
  cleanup(target: DockerIsolationTarget): Promise<DockerIsolationStatus>
}
