type GradleProject = {
  name: string
  directory: string
  includedBuild: boolean
}

const LITERAL = String.raw`(?:"[^"$\\\r\n]+"|'[^'\\\r\n]+')`
const LITERAL_LIST = `${LITERAL}(?:\\s*,\\s*${LITERAL})*`
const PARENTHESIZED_ARGS = new RegExp(`^\\(\\s*(${LITERAL_LIST})(?:\\s*,)?\\s*\\)`)
const GROOVY_ARGS = new RegExp(`^(${LITERAL_LIST})[\\t ]*(?=[\\r\\n;{]|$)`)
const INCLUDED_FILE = new RegExp(`^\\(\\s*file\\(\\s*(${LITERAL})\\s*\\)\\s*\\)`)
const PROJECT_DIRECTORY = new RegExp(
  `^(?:file\\(\\s*|(?:new\\s+)?File\\(\\s*(?:rootDir|settingsDir)\\s*,\\s*)(${LITERAL})\\s*\\)(?:[\\t ]*;)?[\\t ]*(?=[\\r\\n]|$)`
)

export function readGradleSettings(text: string): {
  name: string
  projects: GradleProject[]
  incomplete: boolean
} {
  const code = text.replace(
    /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (token) =>
      token.startsWith('/') || token.startsWith('"""') || token.startsWith("'''")
        ? token.replace(/[^\r\n]/g, ' ')
        : token
  )
  const name = code.match(/^\s*rootProject\.name\s*=\s*["']([^"'$]+)["']/m)?.[1] ?? ''
  const projectDirs = new Map<string, string | null>()
  let incomplete = false
  for (const match of code.matchAll(
    /^[\t ]*project\(\s*["']([^"'$\\]+)["']\s*\)\s*\.projectDir\s*=\s*/gm
  )) {
    const expression = code.slice(match.index + match[0].length)
    const literal = PROJECT_DIRECTORY.exec(expression)?.[1]
    projectDirs.set(match[1].replace(/^:/, ''), literal?.slice(1, -1) ?? null)
    incomplete ||= !literal
  }
  const projects: GradleProject[] = []
  for (const match of code.matchAll(/^[\t ]*(includeBuild|includeFlat|include)\b[\t ]*/gm)) {
    const expression = code.slice(match.index + match[0].length)
    const includedBuild = match[1] === 'includeBuild'
    const args =
      PARENTHESIZED_ARGS.exec(expression)?.[1] ??
      (includedBuild ? INCLUDED_FILE.exec(expression)?.[1] : undefined) ??
      GROOVY_ARGS.exec(expression)?.[1]
    if (match[1] === 'includeFlat' || !args) {
      incomplete = true
      continue
    }
    const paths = [...args.matchAll(new RegExp(LITERAL, 'g'))].map(([path]) => path.slice(1, -1))
    if (includedBuild && paths.length !== 1) {
      incomplete = true
      continue
    }
    for (const rawPath of paths) {
      const project = rawPath.replace(/^:/, '')
      const override = projectDirs.get(project)
      if (!includedBuild && (!project || override === null)) {
        incomplete = true
        continue
      }
      projects.push({
        name: includedBuild ? '' : (project.split(':').at(-1) ?? ''),
        directory: includedBuild ? rawPath : (override ?? project.replace(/:/g, '/')),
        includedBuild
      })
    }
  }
  return { name, projects, incomplete }
}
