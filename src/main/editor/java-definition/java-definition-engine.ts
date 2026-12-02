import { runProcess } from '@orca/process-host'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  isJavaDefinitionPath,
  MAX_JAVA_DEFINITION_SOURCE_LENGTH,
  type JavaDefinition,
  type JavaDefinitionRequest
} from '../../../shared/editor-language/java-definition-contract'
import { resolveJavaExecutable } from '../../java/java-executable'
import source from './OrcaJavaDefinition.java?raw'

const JAVA_LAUNCH_ENV_OPTIONS = new Set([
  'CLASSPATH',
  'JAVA_TOOL_OPTIONS',
  'JDK_JAVA_OPTIONS',
  '_JAVA_OPTIONS'
])

export async function findJavaDefinition(
  root: string,
  { relativePath, text, offset }: JavaDefinitionRequest
): Promise<JavaDefinition | null> {
  const java = await resolveJavaExecutable()
  if (!java) {
    return null
  }
  const dir = await mkdtemp(join(tmpdir(), 'orca-java-definition-'))
  try {
    const launcher = join(dir, 'OrcaJavaDefinition.java')
    await writeFile(launcher, source, { mode: 0o600 })
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) => !JAVA_LAUNCH_ENV_OPTIONS.has(name.toUpperCase())
      )
    )
    const input = [root, relativePath, String(offset), text]
      .map((value) => Buffer.from(value).toString('base64'))
      .join('\n')
    const result = await runProcess({
      program: java,
      args: ['-Xmx256m', '-cp', dir, launcher],
      cwd: dir,
      env,
      input: `${input}\n`,
      timeoutMs: 8_000,
      maxOutputBytes: MAX_JAVA_DEFINITION_SOURCE_LENGTH * 4 + 32_768,
      killOnOutputLimit: true
    })
    if (result.code !== 0 || result.outputTruncated || result.timedOut || !result.stdout) {
      return null
    }
    const fields = result.stdout.trimEnd().split('\t')
    if (fields.length !== 4) {
      return null
    }
    const [path, from, to, content] = fields
    const target = Buffer.from(path, 'base64').toString()
    const targetText = Buffer.from(content, 'base64').toString()
    const start = Number(from)
    const end = Number(to)
    return isJavaDefinitionPath(target) &&
      targetText.length <= MAX_JAVA_DEFINITION_SOURCE_LENGTH &&
      Number.isInteger(start) &&
      Number.isInteger(end) &&
      start >= 0 &&
      start < end &&
      end <= targetText.length
      ? { relativePath: target, text: targetText, start, end }
      : null
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
