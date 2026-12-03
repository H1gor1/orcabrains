// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  patchIntelliJRunConfiguration,
  readIntelliJRunConfigurationForm
} from './intellij-run-configuration-edit'

describe('IntelliJ run configuration XML edits', () => {
  it('changes only the selected XML values and keeps duplicated environment file settings aligned', () => {
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<component name="ProjectRunConfigurationManager">',
      "  <configuration name='Local' type='SpringBootApplicationConfigurationType' factoryName='Spring Boot'>",
      '    <!-- keep preferences, quotes and CRLF -->',
      '    <option name="VM_PARAMETERS" value="-Dcustom=true" />',
      '    <option name="envFilePaths"><option value="$PROJECT_DIR$/.env" /></option>',
      '    <extension name="net.ashald.envfile">',
      '      <option name="IS_ENABLED" value="true" />',
      '      <ENTRIES><ENTRY PARSER="env" PATH=".env" /></ENTRIES>',
      '    </extension>',
      '    <extension name="third-party"><!-- <untouched> --></extension>',
      '  </configuration>',
      '  <configuration name="Local" type="Application" />',
      '</component>',
      ''
    ].join('\r\n')
    const id = 'intellij:["SpringBootApplicationConfigurationType","Spring Boot","Local"]'
    const result = patchIntelliJRunConfiguration(xml, id, {
      name: 'Dev & <test>',
      envFiles: '$PROJECT_DIR$/config/.env'
    })

    expect(result.id).toBe(
      'intellij:["SpringBootApplicationConfigurationType","Spring Boot","Dev & <test>"]'
    )
    expect(result.xml).toBe(
      xml
        .replace("name='Local'", "name='Dev &amp; &lt;test>'")
        .replace('value="$PROJECT_DIR$/.env"', 'value="$PROJECT_DIR$/config/.env"')
        .replace('PATH=".env"', 'PATH="$PROJECT_DIR$/config/.env"')
    )
  })

  it('round-trips escaped environment values through a self-closing configuration', () => {
    const xml =
      '<component name="ProjectRunConfigurationManager"><configuration name="Local" type="NodeJSConfigurationType" /></component>'
    const id = 'intellij:["NodeJSConfigurationType","","Local"]'
    const environment = { VALUE: 'one\r\ntwo\t"&<>' }
    const result = patchIntelliJRunConfiguration(xml, id, {
      'path-to-js-file': '$PROJECT_DIR$/src/index.js',
      environment: JSON.stringify(environment)
    })

    expect(result.xml).toContain('value="one&#13;&#10;two&#9;&quot;&amp;&lt;>"')
    const fields = readIntelliJRunConfigurationForm(result.xml, id).fields
    expect(JSON.parse(fields.find(({ key }) => key === 'environment')!.value)).toEqual(environment)
    expect(fields.find(({ key }) => key === 'path-to-js-file')?.value).toBe(
      '$PROJECT_DIR$/src/index.js'
    )
  })

  it('rejects duplicate or stale configuration identities and DTDs', () => {
    const id = 'intellij:["Application","","Local"]'
    const configuration = '<configuration name="Local" type="Application" />'
    const wrap = (children: string) =>
      `<component name="ProjectRunConfigurationManager">${children}</component>`

    expect(() => patchIntelliJRunConfiguration(wrap(configuration.repeat(2)), id, {})).toThrow(
      'duplicate run configurations'
    )
    expect(() => patchIntelliJRunConfiguration(wrap(''), id, {})).toThrow('could not be found')
    expect(() =>
      patchIntelliJRunConfiguration(
        `<!DOCTYPE component [<!ENTITY injected "Local">]>${wrap(configuration)}`,
        id,
        {}
      )
    ).toThrow('could not be found')
  })
})
