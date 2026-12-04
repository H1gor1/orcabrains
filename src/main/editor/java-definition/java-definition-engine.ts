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
import { javaIdentifierAt, javaReferenceCandidates } from './java-reference-candidates'
import source from './OrcaJavaDefinition.java?raw'

const JAVA_LAUNCH_ENV_OPTIONS = new Set([
  'CLASSPATH',
  'JAVA_TOOL_OPTIONS',
  'JDK_JAVA_OPTIONS',
  '_JAVA_OPTIONS'
])

export async function findJavaDefinition(
  root: string,
  request: JavaDefinitionRequest
): Promise<JavaDefinition | null> {
  return (await runJavaSourceLookup(root, request))[0] ?? null
}

export async function findJavaReferences(
  root: string,
  request: JavaDefinitionRequest
): Promise<JavaDefinition[]> {
  const name = javaIdentifierAt(request.text, request.offset)
  if (!name) {
    return []
  }
  const candidates = await javaReferenceCandidates(root, name)
  return runJavaSourceLookup(root, request, candidates)
}

async function runJavaSourceLookup(
  root: string,
  { relativePath, text, offset }: JavaDefinitionRequest,
  candidates?: string[]
): Promise<JavaDefinition[]> {
  const java = await resolveJavaExecutable()
  if (!java) {
    return []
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
    const input = [root, relativePath, String(offset), text, ...(candidates ?? [])]
      .map((value) => Buffer.from(value).toString('base64'))
      .join('\n')
    const result = await runProcess({
      program: java,
      args: ['-Xmx256m', '-cp', dir, launcher, ...(candidates ? ['references'] : [])],
      cwd: dir,
      env,
      input: `${input}\n`,
      timeoutMs: candidates ? 12_000 : 8_000,
      maxOutputBytes: MAX_JAVA_DEFINITION_SOURCE_LENGTH * 4 + 32_768,
      killOnOutputLimit: true
    })
    if (result.code !== 0 || result.outputTruncated || result.timedOut || !result.stdout) {
      return []
    }
    return result.stdout.trimEnd().split('\n').flatMap(parseJavaLocation)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

function parseJavaLocation(line: string): JavaDefinition[] {
  const fields = line.trimEnd().split('\t')
  if (fields.length !== 3) {
    return []
  }
  const [path, spans, content] = fields
  const relativePath = Buffer.from(path, 'base64').toString()
  const text = Buffer.from(content, 'base64').toString()
  if (!isJavaDefinitionPath(relativePath) || text.length > MAX_JAVA_DEFINITION_SOURCE_LENGTH) {
    return []
  }
  return spans.split(',').flatMap((span) => {
    const [start, end] = span.split(':').map(Number)
    return Number.isInteger(start) &&
      Number.isInteger(end) &&
      start >= 0 &&
      start < end &&
      end <= text.length
      ? [{ relativePath, text, start, end }]
      : []
  })
}
