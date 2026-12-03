// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  buildIntelliJProjectFiles,
  readIntelliJModuleDirectory,
  readIntelliJModuleFiles
} from './intellij-project-files'

describe('IntelliJ project metadata', () => {
  it('reads the IntelliJ Community build module shape', () => {
    const index =
      '<project version="4"><component name="ProjectModuleManager"><modules><module fileurl="file://$PROJECT_DIR$/build/intellij.idea.community.build.iml" filepath="$PROJECT_DIR$/build/intellij.idea.community.build.iml" /></modules></component></project>'
    const descriptor =
      '<module relativePaths="true" type="JAVA_MODULE" version="4"><component name="NewModuleRootManager" inherit-compiler-output="true"><exclude-output /><content url="file://$MODULE_DIR$" /></component></module>'
    expect(readIntelliJModuleFiles(index)).toEqual(['build/intellij.idea.community.build.iml'])
    expect(readIntelliJModuleDirectory(descriptor, 'build/intellij.idea.community.build.iml')).toBe(
      'build'
    )
  })

  it('round-trips unique workspace directories and XML attribute whitespace', () => {
    const files = buildIntelliJProjectFiles([
      { kind: 'Maven', name: 'root', directory: '', commands: [] },
      { kind: 'JavaScript', name: 'app', directory: 'apps/a & "b"\t', commands: [] },
      { kind: 'Gradle', name: 'same', directory: 'apps/a & "b"\t', commands: [] }
    ])
    const index = files.at(-1)!
    expect(index.path).toBe('.idea/modules.xml')
    expect(readIntelliJModuleFiles(index.content)).toEqual([
      '.idea/orcabrains-modules/orca-root.iml',
      '.idea/orcabrains-modules/orca-a-b.iml'
    ])
    expect(
      files.slice(0, -1).map((file) => readIntelliJModuleDirectory(file.content, file.path))
    ).toEqual(['', 'apps/a & "b"\t'])
    expect(files[1].content).toContain('&amp; &quot;b&quot;&#9;')
  })

  it('resolves module and project macros according to the descriptor location', () => {
    const descriptor = (url: string) =>
      `<module><component name="NewModuleRootManager"><content url="file://${url}" /></component></module>`
    expect(readIntelliJModuleDirectory(descriptor('$MODULE_DIR$'), '.idea/root.iml')).toBe('')
    expect(readIntelliJModuleDirectory(descriptor('$MODULE_DIR$'), 'apps/a/.idea/a.iml')).toBe(
      'apps/a'
    )
    expect(
      readIntelliJModuleDirectory(descriptor('$MODULE_DIR$/../..'), '.idea/nested/a.iml')
    ).toBe('')
    expect(readIntelliJModuleDirectory(descriptor('$PROJECT_DIR$/apps/a'), '.idea/a.iml')).toBe(
      'apps/a'
    )
    expect(
      readIntelliJModuleDirectory(descriptor('$PROJECT_DIR$/../outside'), '.idea/a.iml')
    ).toBeNull()
  })

  it('generates unique case-insensitive descriptor names deterministically', () => {
    const modules = [
      { kind: 'Maven' as const, name: 'one', directory: 'a/App', commands: [] },
      { kind: 'Maven' as const, name: 'two', directory: 'b/app', commands: [] },
      { kind: 'Maven' as const, name: 'three', directory: 'c/app-2', commands: [] }
    ]
    const paths = buildIntelliJProjectFiles(modules).map((file) => file.path)
    expect(paths).toEqual([
      '.idea/orcabrains-modules/orca-app.iml',
      '.idea/orcabrains-modules/orca-app-2.iml',
      '.idea/orcabrains-modules/orca-app-2-2.iml',
      '.idea/modules.xml'
    ])
    expect(buildIntelliJProjectFiles(modules.toReversed()).map((file) => file.path)).toEqual(paths)
  })

  it('rejects paths that escape the workspace or use unsupported macros', () => {
    const index = `<project><component name="ProjectModuleManager"><modules>
      <module filepath="$PROJECT_DIR$/apps/ok.iml" />
      <module filepath="$PROJECT_DIR$/../outside.iml" />
      <module fileurl="file://$OTHER$/no.iml" />
      <module filepath="$PROJECT_DIR$/a.iml" fileurl="file://$PROJECT_DIR$/b.iml" />
    </modules></component></project>`
    expect(readIntelliJModuleFiles(index)).toEqual(['apps/ok.iml'])
    expect(readIntelliJModuleFiles('<project>')).toBeNull()
    expect(
      readIntelliJModuleDirectory(
        '<module><component name="NewModuleRootManager"><content url="file://$MODULE_DIR$/../../outside" /></component></module>',
        'dir/a.iml'
      )
    ).toBeNull()
    expect(
      readIntelliJModuleDirectory(
        '<module><component name="NewModuleRootManager"><content url="file://$MODULE_DIR$/.." /></component></module>',
        'dir/a.iml'
      )
    ).toBe('')
  })
})
