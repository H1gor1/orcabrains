import { spawnProcess } from '@orca/process-host'
import { forceTerminateProcessTree } from '@orca/process-host/process-tree-termination'
import type { MavenJavaDebugTarget } from '../../../shared/ide-debug/java-debug-contract'

export type MavenDebugLaunch = MavenJavaDebugTarget & { program: string; env: NodeJS.ProcessEnv }

export class MavenDebugProcess {
  private readonly child: ReturnType<typeof spawnProcess>
  private termination?: Promise<boolean>

  constructor(
    launch: MavenDebugLaunch,
    cwd: string,
    port: string,
    onOutput: (text: string) => void,
    onError: (error: Error) => void,
    onClose: (code: number | null) => void
  ) {
    if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
      throw new Error('The Java debugger returned an invalid port.')
    }
    const property = `-D${launch.vmArgumentsProperty}=`
    const jdwp = `-agentlib:jdwp=transport=dt_socket,server=n,suspend=y,address=127.0.0.1:${port}`
    const configured = launch.args.findLast((arg) => arg.startsWith(property))
    this.child = spawnProcess({
      program: launch.program,
      args: [
        ...launch.args.filter((arg) => !arg.startsWith(property)),
        configured ? `${property}${jdwp} ${configured.slice(property.length)}` : property + jdwp
      ],
      cwd,
      env: launch.env,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe']
    })
    for (const stream of [this.child.stdout, this.child.stderr]) {
      stream?.setEncoding('utf8').on('data', onOutput)
      stream?.on('error', onError)
    }
    this.child.once('error', onError)
    this.child.once('close', (code) => {
      void Promise.resolve(this.termination).then(() => onClose(code))
    })
  }

  stop(): void {
    this.termination ??= forceTerminateProcessTree(this.child)
  }
}
