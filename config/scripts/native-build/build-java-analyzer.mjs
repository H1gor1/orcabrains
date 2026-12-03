import { spawnProcess } from '@orca/process-host'
import { createHash } from 'node:crypto'
import { chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import linuxVerification from './linux/verify-linux-glibc-floor.cjs'
import {
  findDynamicVcRuntimeImports,
  readPeImportedDllNames
} from './windows/windows-pe-imports.mjs'

const ROOT = resolve(import.meta.dirname, '../../..')
const VERSION = 'v0.3.11'
const REVISION = 'e10a09e46919d7502ecb04e3678d4298a4349a67'
const SOURCE_SHA256 = '3f49937626a0150e6f669919d6817508136883fa77d276db7dbd31ace28ec344'
const LINUX_RUST_IMAGE =
  'docker.io/library/rust:1.95-bullseye@sha256:28afaeb8445f2a2e7d878bd34ed39ba02bb517efb29986188cbd59b7cf4f2fdf'
const MAC_ASSETS = {
  x64: ['x86_64', '8f102cd9a5914ecf6991f84828336eb3f3959689bc0d6618ae295f8f3590cd89'],
  arm64: ['aarch64', 'c2d8a550dae8e20a3a62b6335f8c499b1e350e9fe644784554e553b5bae6fa0f']
}
const WINDOWS_TARGETS = { x64: 'x86_64-pc-windows-msvc', arm64: 'aarch64-pc-windows-msvc' }

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function download(url, digest) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${response.status}`)
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  if (sha256(bytes) !== digest) {
    throw new Error(`Unexpected SHA-256 for ${url}`)
  }
  return bytes
}

function run(program, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnProcess({ program, args, stdio: 'inherit', ...options })
    child.once('error', reject)
    child.once('close', (code) => {
      if (code === 0) {
        resolve()
      } else {
        reject(new Error(`java-analyzer build: ${program} exited with status ${code}`))
      }
    })
  })
}

async function buildFromSource(stage, platform, arch, output) {
  const source = join(stage, 'source')
  const archive = join(stage, 'source.tar.gz')
  await mkdir(source)
  await writeFile(
    archive,
    await download(
      `https://codeload.github.com/l0ng-ai/java-analyzer/tar.gz/${REVISION}`,
      SOURCE_SHA256
    )
  )
  await run('tar', ['-xzf', 'source.tar.gz', '--strip-components=1', '-C', 'source'], {
    cwd: stage
  })
  const cargoArgs = ['build', '--locked', '--release', '--package', 'java-analyzer']
  const profile = { CARGO_PROFILE_RELEASE_DEBUG: '0', CARGO_PROFILE_RELEASE_STRIP: 'debuginfo' }
  if (platform === 'linux') {
    // The upstream GNU release binary requires glibc 2.34.
    await run('docker', [
      'run',
      '--rm',
      '--platform',
      arch === 'x64' ? 'linux/amd64' : 'linux/arm64',
      '--user',
      `${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`,
      '--volume',
      `${stage}:/work`,
      '--workdir',
      '/work/source',
      '--env',
      'CARGO_HOME=/work/cargo',
      ...Object.entries(profile).flatMap(([key, value]) => ['--env', `${key}=${value}`]),
      LINUX_RUST_IMAGE,
      'cargo',
      ...cargoArgs,
      '--jobs',
      '4'
    ])
    await copyFile(join(source, 'target', 'release', 'java-analyzer'), output)
    return
  }

  const target = WINDOWS_TARGETS[arch]
  await run('rustup', ['target', 'add', target])
  // Windows must be able to run the helper without an extra Visual C++ redistributable.
  await run('cargo', [...cargoArgs, '--target', target], {
    cwd: source,
    env: { ...process.env, ...profile, RUSTFLAGS: '-C target-feature=+crt-static' }
  })
  await copyFile(join(source, 'target', target, 'release', 'java-analyzer.exe'), output)
}

export async function buildJavaAnalyzer({ platform = process.platform, arch = process.arch } = {}) {
  if (!Object.hasOwn(MAC_ASSETS, arch) || !['darwin', 'linux', 'win32'].includes(platform)) {
    throw new Error(`Unsupported java-analyzer target: ${platform}-${arch}`)
  }
  const buildDir = join(ROOT, 'native', 'java-analyzer', '.build')
  const outputDir = join(buildDir, `${platform}-${arch}`)
  const name = platform === 'win32' ? 'java-analyzer.exe' : 'java-analyzer'
  const output = join(outputDir, name)
  const stampPath = `${output}.sha256`
  const fingerprint = sha256(await readFile(import.meta.filename))
  const cached = await Promise.all([readFile(output), readFile(stampPath, 'utf8')]).catch(
    () => null
  )
  if (cached && cached[1] === `${fingerprint} ${sha256(cached[0])}\n`) {
    return output
  }

  await mkdir(outputDir, { recursive: true })
  const stage = await mkdtemp(join(buildDir, 'stage-'))
  try {
    const executableDir = join(stage, 'bin')
    await mkdir(executableDir)
    const candidate = join(executableDir, name)
    if (platform === 'darwin') {
      const [assetArch, digest] = MAC_ASSETS[arch]
      const url = `https://github.com/l0ng-ai/java-analyzer/releases/download/${VERSION}/java-analyzer-macos-${assetArch}.gz`
      await writeFile(candidate, gunzipSync(await download(url, digest)))
    } else {
      await buildFromSource(stage, platform, arch, candidate)
    }
    if (platform === 'linux') {
      if (!linuxVerification.collectNativeBinaries(executableDir).includes(candidate)) {
        throw new Error('The java-analyzer build did not produce an ELF executable')
      }
      linuxVerification.verifyLinuxGlibcFloor(executableDir, { targetArch: arch })
    }
    if (platform === 'win32') {
      const imports = findDynamicVcRuntimeImports(readPeImportedDllNames(await readFile(candidate)))
      if (imports.length > 0) {
        throw new Error(`java-analyzer.exe imports ${imports.join(', ')}; static CRT is required`)
      }
    } else {
      await chmod(candidate, 0o755)
    }

    const stamp = join(stage, 'stamp')
    await writeFile(stamp, `${fingerprint} ${sha256(await readFile(candidate))}\n`)
    await rename(candidate, output)
    await rename(stamp, stampPath)
    return output
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(await buildJavaAnalyzer())
}
