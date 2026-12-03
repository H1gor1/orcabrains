import { runProcess } from '@orca/process-host'
import { stripVTControlCharacters } from 'node:util'
import { z } from 'zod'
import type { EditorESLintResult } from '../../../shared/editor-language/editor-eslint-contract'
import { translateMain } from '../../i18n/main-i18n'
import { discoverProjectESLint } from './project-eslint-discovery'

const MAX_DIAGNOSTICS = 500
type ProcessResult = Awaited<ReturnType<typeof runProcess>>
const lineOrColumn = z.lazy(() => z.int().positive())
const lintOutput = z.lazy(() =>
  z
    .array(
      z.object({
        messages: z.array(
          z.object({
            severity: z.union([z.literal(1), z.literal(2)]),
            message: z.string(),
            ruleId: z.string().nullish(),
            line: lineOrColumn.optional(),
            column: lineOrColumn.optional(),
            endLine: lineOrColumn.optional(),
            endColumn: lineOrColumn.optional()
          })
        )
      })
    )
    .max(1)
)
const legacyHtmlConfig = z.lazy(() =>
  z.object({ parser: z.string().nullish(), processor: z.string().nullish() })
)

function checkProcess(result: ProcessResult, allowedCodes: number[]): void {
  if (result.timedOut) {
    throw new Error(translateMain('editor.eslint.timeout', 'ESLint timed out.'))
  }
  if (result.outputTruncated) {
    throw new Error(translateMain('editor.eslint.outputLimit', 'ESLint returned too much output.'))
  }
  if (result.code === null || !allowedCodes.includes(result.code)) {
    const detail = stripVTControlCharacters(result.stderr).trim().slice(0, 2000)
    throw new Error(detail || translateMain('editor.eslint.failed', 'ESLint could not run.'))
  }
}

export async function runProjectESLint(
  root: string,
  filePath: string,
  text: string,
  signal?: AbortSignal
): Promise<EditorESLintResult> {
  const plan = await discoverProjectESLint(root, filePath)
  if ('reason' in plan) {
    const message =
      plan.reason === 'config'
        ? translateMain(
            'editor.eslint.noConfig',
            'No ESLint configuration was found in this workspace.'
          )
        : translateMain(
            'editor.eslint.noInstallation',
            'No local ESLint installation was found in this workspace.'
          )
    return { kind: 'skipped', message }
  }
  if (!plan.flatPath && plan.major >= 10) {
    return {
      kind: 'skipped',
      message: translateMain(
        'editor.eslint.legacyConfig',
        'This project uses legacy configuration, which requires ESLint 9 or earlier.'
      )
    }
  }
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    ESLINT_USE_FLAT_CONFIG: String(Boolean(plan.flatPath))
  }
  delete env.NODE_OPTIONS
  delete env.NODE_PATH
  const run = (args: string[], input?: string): Promise<ProcessResult> =>
    runProcess({
      program: process.execPath,
      args: [plan.entry, ...args],
      cwd: plan.cwd,
      env,
      signal,
      input,
      timeoutMs: 15_000,
      maxOutputBytes: 512 * 1024,
      killOnOutputLimit: true,
      detached: process.platform !== 'win32',
      terminationBarrier: true
    })

  if (!plan.flatPath && /\.html$/i.test(filePath)) {
    // Legacy ESLint can send any stdin filename to Espree, including unconfigured HTML.
    const config = await run(['--print-config', filePath])
    checkProcess(config, [0])
    const parsed = legacyHtmlConfig.safeParse(JSON.parse(config.stdout))
    if (
      !parsed.success ||
      (!parsed.data.parser?.includes('angular-eslint') && !parsed.data.processor)
    ) {
      return {
        kind: 'skipped',
        message: translateMain(
          'editor.eslint.htmlNotConfigured',
          'The project has no ESLint template configuration for this file.'
        )
      }
    }
  }

  const args = ['--stdin', '--stdin-filename', filePath, '--format', 'json']
  if (plan.flatPath) {
    args.push('--config', plan.flatPath)
  }
  const output = await run(args, text)
  checkProcess(output, [0, 1])
  const results = lintOutput.parse(JSON.parse(output.stdout))
  const messages = results[0]?.messages ?? []
  if (
    !results.length ||
    messages.some(
      ({ message, line, ruleId }) => !line && !ruleId && /^File ignored\b/.test(message)
    )
  ) {
    return {
      kind: 'skipped',
      message: translateMain(
        'editor.eslint.fileIgnored',
        'ESLint ignored this file or has no matching configuration.'
      )
    }
  }
  return {
    kind: 'linted',
    total: messages.length,
    diagnostics: messages.slice(0, MAX_DIAGNOSTICS).map(({ line, column, ...message }) => ({
      ...message,
      line: line ?? 1,
      column: column ?? 1
    }))
  }
}
