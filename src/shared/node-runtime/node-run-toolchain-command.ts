import { Range, valid } from 'semver'
import { quotePowerShellLiteral } from '../shell/launch/powershell-native-argument'
import { quotePosixShell } from '../shell/launch/shell-argument-quoting'
import { POSIX_NODE_EXECUTABLES } from './installed-node-executables'

export type NodeRunInterpreter = {
  executable: string
  homeRelative?: boolean
}

export type NodeRunToolchain =
  | { interpreter: NodeRunInterpreter }
  | { version: string; source: string }

export const NODE_LTS_ALIAS = /^lts\/(?:\*|[a-z][a-z0-9-]*)$/i

const comparisonOperators = {
  '': ['-eq', '-eq'],
  '=': ['-eq', '-eq'],
  '>': ['-gt', '-ge'],
  '>=': ['-ge', '-ge'],
  '<': ['-lt', '-lt'],
  '<=': ['-le', '-lt']
} as const

function stableComparisons(version: string) {
  return new Range(version).set.map((group) => {
    const comparisons = group.flatMap((comparison) => {
      if (typeof comparison.semver === 'symbol') {
        return []
      }
      const { major, minor, patch, prerelease } = comparison.semver
      const operator = comparisonOperators[comparison.operator || ''][prerelease.length > 0 ? 1 : 0]
      return [{ major, minor, patch, operator, prerelease: prerelease.length > 0 }]
    })
    return comparisons.some(({ operator, prerelease }) => operator === '-eq' && prerelease)
      ? null
      : comparisons
  })
}

const POSIX_NODE_MANAGER_EXECUTABLES = [
  '"${NVM_DIR:-$HOME/.nvm}"/versions/node/*/bin/node',
  '"${FNM_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/fnm}"/node-versions/*/installation/bin/node',
  '"${MISE_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/mise}"/installs/node/*/bin/node',
  '"${ASDF_DATA_DIR:-$HOME/.asdf}"/installs/nodejs/*/bin/node',
  '"${VOLTA_HOME:-$HOME/.volta}"/tools/image/node/*/bin/node',
  '"${N_PREFIX:-/usr/local}"/n/versions/node/*/bin/node',
  ...POSIX_NODE_EXECUTABLES.filter((path) => !/shims\/node|\.volta\/bin\/node/.test(path))
]

function posixVersionCheck(version: string): string {
  if (NODE_LTS_ALIAS.test(version)) {
    return '[ -n "$orca_alias" ] && [ "${actual#v}" = "${orca_alias#v}" ]'
  }
  const exact = valid(version.replace(/^=\s*/, ''))
  if (exact) {
    return `[ "\${actual#v}" = ${quotePosixShell(exact)} ]`
  }
  const matches = stableComparisons(version)
    .map(
      (group) =>
        group
          ?.map(
            ({ major, minor, patch, operator }) =>
              `orca_compare ${major} ${minor} ${patch} ${operator}`
          )
          .join(' && ') || (group ? 'true' : 'false')
    )
    .map((group) => `{ ${group}; }`)
    .join(' || ')
  return [
    'value=${actual#v}',
    'case "$value" in *[!0-9.]*|*.*.*.*) continue;; *.*.*) :;; *) continue;; esac',
    'major=${value%%.*}; rest=${value#*.}; minor=${rest%%.*}; patch=${rest#*.}',
    'case "$major:$minor:$patch" in :*|*::*|*:) continue;; esac',
    matches
  ].join('; ')
}

function posixLtsAlias(version: string): string[] {
  if (!NODE_LTS_ALIAS.test(version)) {
    return []
  }
  return [
    'alias_root="${NVM_DIR:-$HOME/.nvm}/alias/lts"',
    `orca_alias=$(cat "$alias_root"/${quotePosixShell(version.slice(4).toLowerCase())} 2>/dev/null)`,
    'case "$orca_alias" in lts/*) alias_name=${orca_alias#lts/}; case "$alias_name" in ""|*[!a-zA-Z0-9-]*) orca_alias=;; *) orca_alias=$(cat "$alias_root/$alias_name" 2>/dev/null);; esac;; esac',
    'case "$orca_alias" in ""|*[!v0-9.]*) orca_alias=;; esac'
  ]
}

function posixNodeSelection(toolchain: NodeRunToolchain): string[] {
  if ('interpreter' in toolchain) {
    const { executable, homeRelative } = toolchain.interpreter
    const path = quotePosixShell(executable)
    const candidate = homeRelative ? `"$HOME"/${path}` : path
    return [
      `orca_node=${candidate}`,
      'case "$orca_node" in /*) :;; */*) orca_node="$PWD/$orca_node";; *) orca_node=$(command -v "$orca_node");; esac',
      '[ -f "$orca_node" ] && [ -x "$orca_node" ] || orca_node='
    ]
  }
  return [
    'orca_node=',
    'orca_compare() { if [ "$major" -ne "$1" ]; then [ "$major" "$4" "$1" ]; elif [ "$minor" -ne "$2" ]; then [ "$minor" "$4" "$2" ]; else [ "$patch" "$4" "$3" ]; fi; }',
    ...posixLtsAlias(toolchain.version),
    `for candidate in "$(command -v node)" ${POSIX_NODE_MANAGER_EXECUTABLES.join(' ')}; do ${[
      'case "$candidate" in /*/shims/node|/*/.volta/bin/node|"${VOLTA_HOME:-$HOME/.volta}/bin/node") continue;; /*) :;; *) continue;; esac',
      '[ -f "$candidate" ] && [ -x "$candidate" ] || continue',
      'actual=$(NODE_OPTIONS= "$candidate" --version 2>/dev/null) || continue',
      `if ${posixVersionCheck(toolchain.version)}; then orca_node=$candidate; break; fi`
    ].join('; ')}; done`
  ]
}

function windowsVersionCheck(version: string): string {
  if (NODE_LTS_ALIAS.test(version)) {
    return '$orcaAlias -and $actual.TrimStart("v") -eq $orcaAlias.TrimStart("v")'
  }
  const exact = valid(version.replace(/^=\s*/, ''))
  if (exact) {
    return `$actual.TrimStart("v") -eq ${quotePowerShellLiteral(exact)}`
  }
  const matches = stableComparisons(version)
    .map(
      (group) =>
        group
          ?.map(
            ({ major, minor, patch, operator }) =>
              `$number ${operator} [version]"${major}.${minor}.${patch}"`
          )
          .join(' -and ') || (group ? '$true' : '$false')
    )
    .map((group) => `(${group})`)
    .join(' -or ')
  return `[version]::TryParse($actual.TrimStart("v"), [ref]$number) -and (${matches})`
}

function windowsLtsAlias(version: string): string[] {
  if (!NODE_LTS_ALIAS.test(version)) {
    return []
  }
  return [
    '$orcaAlias = $null',
    'if ($env:NVM_HOME) { ' +
      '$aliasRoot = Join-Path $env:NVM_HOME "alias/lts"; ' +
      `$orcaAlias = Get-Content -LiteralPath (Join-Path $aliasRoot ${quotePowerShellLiteral(version.slice(4).toLowerCase())}) -TotalCount 1 -ErrorAction SilentlyContinue; ` +
      "if ($orcaAlias -match '^lts/([a-z][a-z0-9-]*)$') { $orcaAlias = Get-Content -LiteralPath (Join-Path $aliasRoot $Matches[1]) -TotalCount 1 -ErrorAction SilentlyContinue } }"
  ]
}

function windowsNodeSelection(toolchain: NodeRunToolchain): string[] {
  if ('interpreter' in toolchain) {
    const { executable, homeRelative } = toolchain.interpreter
    const path = quotePowerShellLiteral(executable)
    const candidate = homeRelative ? `(Join-Path $HOME ${path})` : path
    return homeRelative || /[\\/]/.test(executable)
      ? [
          `$orcaNode = (Get-Item -LiteralPath ${candidate} -ErrorAction SilentlyContinue | Where-Object { !$_.PSIsContainer }).FullName`
        ]
      : [
          `$orcaNode = (Get-Command -Name ${candidate} -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source`
        ]
  }
  return [
    '$orcaNode = $null',
    '$number = $null',
    ...windowsLtsAlias(toolchain.version),
    '$candidates = @((Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue).Source)',
    '$roots = @(@($env:NVM_HOME, "node.exe"), ' +
      '@($env:FNM_DIR, "installation/node.exe"), ' +
      '@((Join-Path $HOME ".volta/tools/image/node"), "node.exe"), ' +
      '@((Join-Path $HOME ".local/share/mise/installs/node"), "node.exe"))',
    'if ($env:APPDATA) { $roots += ,@((Join-Path $env:APPDATA "fnm/node-versions"), "installation/node.exe") }',
    'if ($env:LOCALAPPDATA) { $roots += ,@((Join-Path $env:LOCALAPPDATA "mise/installs/node"), "node.exe") }',
    'if ($env:VOLTA_HOME) { $roots += ,@((Join-Path $env:VOLTA_HOME "tools/image/node"), "node.exe") }',
    'if ($env:MISE_DATA_DIR) { $roots += ,@((Join-Path $env:MISE_DATA_DIR "installs/node"), "node.exe") }',
    'foreach ($root in $roots) { if ($root[0]) { $candidates += @(Get-ChildItem -LiteralPath $root[0] -Directory -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName $root[1] }) } }',
    'if ($env:ProgramFiles) { $candidates += Join-Path $env:ProgramFiles "nodejs/node.exe" }',
    '$nodeOptions = $env:NODE_OPTIONS',
    'Remove-Item Env:NODE_OPTIONS -ErrorAction SilentlyContinue',
    'try { foreach ($candidate in $candidates) { ' +
      "if (!$candidate -or $candidate -match '[\\\\/](?:shims|\\.volta[\\\\/]bin)[\\\\/]node\\.exe$' -or !(Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }; " +
      '$actual = & $candidate --version 2>$null; ' +
      `if ($LASTEXITCODE -eq 0 -and $actual -is [string] -and (${windowsVersionCheck(toolchain.version)})) { $orcaNode = $candidate; break } } } finally { $env:NODE_OPTIONS = $nodeOptions }`
  ]
}

export function buildNodeRunToolchainCommand(
  command: string,
  toolchain: NodeRunToolchain,
  isWindows: boolean
): string {
  const requirement =
    'interpreter' in toolchain ? toolchain.interpreter.executable : toolchain.version
  const message = `Node.js ${requirement} is unavailable on this workspace host.${'source' in toolchain ? ` Selected by ${toolchain.source}.` : ''}`
  if (isWindows) {
    const script = [
      ...windowsNodeSelection(toolchain),
      `if (!$orcaNode) { $global:LASTEXITCODE = 127; Write-Error ${quotePowerShellLiteral(message)}; return }`,
      '$originalPath = $env:PATH',
      '$env:PATH = (Split-Path -LiteralPath $orcaNode) + ";" + $originalPath',
      'function node { & $orcaNode @args }',
      `try { ${command} } finally { $env:PATH = $originalPath }`
    ].join('; ')
    return `& { ${script} }`
  }

  const script = [
    ...posixNodeSelection(toolchain),
    `if [ -z "$orca_node" ]; then printf "%s\\n" ${quotePosixShell(message)} >&2; exit 127; fi`,
    'export PATH="${orca_node%/*}:$PATH"',
    'node() { "$orca_node" "$@"; }',
    command
  ].join('; ')
  return `sh -c ${quotePosixShell(script)}`
}
