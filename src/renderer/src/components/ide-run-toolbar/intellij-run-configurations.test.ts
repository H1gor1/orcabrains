// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { isDebuggableRunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import { parseIntelliJRunConfigurationElements } from './intellij-run-configuration-xml'
import { convertIntelliJRunConfiguration } from './intellij-run-configurations'

describe('IntelliJ run configuration import', () => {
  it('passes XML arguments as shell literals and holds environment values outside the command', () => {
    const [element] = parseIntelliJRunConfigurationElements(
      `<component name="ProjectRunConfigurationManager">
        <configuration name="Web &amp; API" type="NodeJSConfigurationType"
          path-to-js-file="$PROJECT_DIR$/packages/web/dev server.js"
          working-dir="$PROJECT_DIR$/packages/web"
          node-parameters="--conditions=dev"
          application-parameters="--label &quot;a; b&quot; &quot;$(touch marker)&quot;">
          <envs><env name="TOKEN" value="fixture-secret" /></envs>
          <option name="envFilePaths"><option value="$PROJECT_DIR$/.env" /></option>
          <extension name="net.ashald.envfile">
            <option name="IS_ENABLED" value="true" />
            <ENTRIES>
              <ENTRY PARSER="runconfig" IS_ENABLED="true" />
              <ENTRY PATH=".env" PARSER="env" IS_ENABLED="true" />
            </ENTRIES>
          </extension>
        </configuration>
      </component>`,
      false
    )
    const configuration = convertIntelliJRunConfiguration(element, 'docs/misc/.run/Web.run.xml', {
      workspacePath: '/workspace',
      isWindows: false,
      modules: [],
      wrappers: new Set()
    })

    expect(configuration).toMatchObject({
      name: 'Web & API',
      directory: 'packages/web',
      command:
        "node '--conditions=dev' '/workspace/packages/web/dev server.js' --label 'a; b' '$(touch marker)'",
      node: { entry: 'packages/web/dev server.js', nodeOptions: ['--conditions=dev'] },
      projectFile: { env: { TOKEN: 'fixture-secret' }, envFiles: ['.env'] }
    })
    expect(isDebuggableRunConfiguration(configuration!)).toBe(true)
  })
})
