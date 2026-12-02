import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { resolveExecutableCommandAsync } from '../../shared/shell/command-resolution/node-cli-command-async-resolution'

export async function resolveJavaExecutable(configuredJdk?: string): Promise<string | null> {
  const jdk = configuredJdk ?? process.env.JAVA_HOME
  if (jdk && isAbsolute(jdk)) {
    const java = join(jdk, 'bin', process.platform === 'win32' ? 'java.exe' : 'java')
    if (
      await access(java, constants.X_OK).then(
        () => true,
        () => false
      )
    ) {
      return java
    }
  }
  return configuredJdk ? null : resolveExecutableCommandAsync('java')
}
