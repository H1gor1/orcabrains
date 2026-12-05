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

export type DockerIsolationStatus = {
  enabled: boolean
  supported: boolean
  reason?: string
  project: string | null
  bindIp: string | null
  running: boolean
  composeFiles: string[]
  activeFiles: string[]
  hal: boolean
  ports: DockerIsolationPort[]
}

export type DockerIsolationApi = {
  get(target: DockerIsolationTarget): Promise<DockerIsolationStatus>
  setEnabled(target: DockerIsolationTarget & { enabled: boolean }): Promise<DockerIsolationStatus>
  run(
    target: DockerIsolationTarget & { file: string; action: 'up' | 'down' }
  ): Promise<DockerIsolationStatus>
  cleanup(target: DockerIsolationTarget): Promise<DockerIsolationStatus>
}
