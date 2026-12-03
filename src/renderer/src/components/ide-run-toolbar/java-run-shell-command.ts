import { joinPath } from '@/lib/path'
import { quotePosixShell } from '../../../../shared/shell/launch/shell-argument-quoting'
import { quotePowerShellLiteral } from '../../../../shared/shell/launch/powershell-native-argument'

export function withJavaHome(command: string, javaHome: string, isWindows: boolean): string {
  const bin = joinPath(javaHome, 'bin')
  if (isWindows) {
    return `& { $orcaJavaHome=$env:JAVA_HOME; $orcaJavaPath=$env:Path; try { $env:JAVA_HOME=${quotePowerShellLiteral(javaHome)}; $env:Path=${quotePowerShellLiteral(`${bin};`)}+$env:Path; ${command} } finally { $env:JAVA_HOME=$orcaJavaHome; $env:Path=$orcaJavaPath } }`
  }
  return `env JAVA_HOME=${quotePosixShell(javaHome)} PATH=${quotePosixShell(bin)}:"$PATH" sh -c ${quotePosixShell(command)}`
}

type HostJavaRequirement = {
  javaHome?: string
  sdkName?: string
  version?: number
  requireCompiler?: boolean
}

function withWindowsHostJava(command: string, requirement: HostJavaRequirement): string {
  const { javaHome, sdkName, version, requireCompiler } = requirement
  return [
    '& {',
    `$orcaExpected=${version ?? 0}; $orcaRequested=${quotePowerShellLiteral(javaHome ?? '')}; $orcaSdk=${quotePowerShellLiteral(sdkName ?? '')};`,
    String.raw`if ($orcaRequested.StartsWith('$USER_HOME$') -or $orcaRequested.StartsWith('~')) { $orcaRequested=Join-Path $HOME ($orcaRequested -replace '^(?:\$USER_HOME\$|~)[\\/]?', '') };`,
    '$orcaCandidates=@($orcaRequested);',
    'if (!$orcaRequested) { $orcaCandidates=@($env:JAVA_HOME); $orcaRoots=@((Join-Path $HOME ".jdks")); if ($env:ProgramFiles) { $orcaRoots+=@("Java","Eclipse Adoptium","Microsoft","Amazon Corretto","Zulu","BellSoft" | ForEach-Object { Join-Path $env:ProgramFiles $_ }) }; $orcaCandidates+=@($orcaRoots | ForEach-Object { Get-ChildItem -LiteralPath $_ -Directory -ErrorAction SilentlyContinue } | ForEach-Object FullName) };',
    '$orcaSelected=$null; foreach ($orcaCandidate in $orcaCandidates) {',
    `if (!$orcaCandidate -or !(Test-Path -LiteralPath (Join-Path $orcaCandidate "bin/java.exe") -PathType Leaf)${requireCompiler ? ' -or !(Test-Path -LiteralPath (Join-Path $orcaCandidate "bin/javac.exe") -PathType Leaf)' : ''}) { continue };`,
    String.raw`$orcaRelease=Get-Content -LiteralPath (Join-Path $orcaCandidate "release") -ErrorAction SilentlyContinue | Select-String '^JAVA_VERSION="(?:1\.)?(\d+)' | Select-Object -First 1;`,
    '$orcaMajor=if ($orcaRelease) {[int]$orcaRelease.Matches[0].Groups[1].Value} else {0};',
    'if (($orcaRequested -or (Split-Path -Leaf $orcaCandidate) -eq $orcaSdk) -and $orcaMajor -ge $orcaExpected) { $orcaSelected=$orcaCandidate; break }; if ($orcaExpected -gt 0 -and $orcaMajor -eq $orcaExpected) {$orcaSelected=$orcaCandidate} };',
    `if (!$orcaSelected) { Write-Error ${quotePowerShellLiteral('Could not find the configured JDK on this host. Set an installed JDK path in the run configuration.')}; $global:LASTEXITCODE=1; return };`,
    '$orcaJavaHome=$env:JAVA_HOME; $orcaJavaPath=$env:Path;',
    `try { $env:JAVA_HOME=$orcaSelected; $env:Path=(Join-Path $orcaSelected "bin") + ";" + $env:Path; ${command} } finally { $env:JAVA_HOME=$orcaJavaHome; $env:Path=$orcaJavaPath }`,
    '}'
  ].join(' ')
}

export function withHostJava(
  command: string,
  requirement: HostJavaRequirement,
  isWindows: boolean
): string {
  const { javaHome, sdkName, version, requireCompiler } = requirement
  if (!javaHome && !sdkName && !version) {
    return command
  }
  if (isWindows) {
    return withWindowsHostJava(command, requirement)
  }
  const script = [
    'orca_cmd=$1; orca_java=$2; orca_sdk=$3; orca_version=$4; orca_compiler=$5;',
    'orca_jdk() { [ -x "$1/bin/java" ] && { [ -z "$orca_compiler" ] || [ -x "$1/bin/javac" ]; }; };',
    'orca_major() { orca_release=$(sed -n \'s/^JAVA_VERSION="\\([^"]*\\)".*$/\\1/p\' "$1/release" 2>/dev/null); orca_release=${orca_release#1.}; printf "%s" "${orca_release%%[!0-9]*}"; };',
    'orca_launch() { export JAVA_HOME="$1"; export PATH="$JAVA_HOME/bin:$PATH"; exec sh -c "$orca_cmd"; };',
    'case "$orca_java" in \'$USER_HOME$\'/*) orca_java="$HOME/${orca_java#*/}";; "~/"*) orca_java="$HOME/${orca_java#*/}";; esac;',
    'if [ -n "$orca_java" ]; then',
    'orca_current=$(orca_major "$orca_java");',
    'if orca_jdk "$orca_java" && { [ -z "$orca_version" ] || [ "${orca_current:-0}" -ge "$orca_version" ]; }; then orca_launch "$orca_java"; fi;',
    'else',
    'for orca_candidate in "${JAVA_HOME:-}" "$HOME/.jdks/"* "${SDKMAN_DIR:-$HOME/.sdkman}/candidates/java/"* "$HOME/.gradle/jdks/"* /usr/lib/jvm/* /usr/java/* /Library/Java/JavaVirtualMachines/*/Contents/Home; do',
    '[ -n "$orca_candidate" ] && orca_jdk "$orca_candidate" || continue;',
    'orca_current=$(orca_major "$orca_candidate");',
    'if [ -n "$orca_sdk" ] && [ "${orca_candidate##*/}" = "$orca_sdk" ] && { [ -z "$orca_version" ] || [ "${orca_current:-0}" -ge "$orca_version" ]; }; then orca_launch "$orca_candidate"; fi;',
    'if [ -n "$orca_version" ] && [ "$orca_current" = "$orca_version" ]; then orca_match=$orca_candidate; fi;',
    'done;',
    'if [ -n "${orca_match:-}" ]; then orca_launch "$orca_match"; fi;',
    'fi;',
    'printf "Could not find the configured JDK on this host (%s). Set an installed JDK path in the run configuration.\\n" "${orca_java:-${orca_sdk:-$orca_version}}" >&2; exit 1'
  ].join(' ')
  return `sh -c ${[script, 'orca-java', command, javaHome ?? '', sdkName ?? '', version?.toString() ?? '', requireCompiler ? 'yes' : ''].map(quotePosixShell).join(' ')}`
}
