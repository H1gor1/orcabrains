import { translate } from '@/i18n/i18n'
import {
  ideaOption,
  intelliJRunConfigurationIdentity,
  parseIntelliJRunConfigurationElements
} from './intellij-run-configuration-xml'
import { IntelliJRunXmlPatch } from './intellij-run-xml-patch'
import { intelliJRunEnvironmentFields } from './intellij-run-environment-edit'

import {
  bindIntelliJRunList,
  bindIntelliJRunScalar,
  type FieldDefinition,
  type IntelliJRunField,
  type IntelliJRunFieldBinding
} from './intellij-run-field-bindings'

export type { IntelliJRunField } from './intellij-run-field-bindings'
export type IntelliJRunConfigurationForm = { typeLabel: string; fields: IntelliJRunField[] }

const TYPE_LABELS = new Map([
  ['SpringBootApplicationConfigurationType', 'Spring Boot'],
  ['Application', 'Application'],
  ['JarApplication', 'JAR Application'],
  ['JUnit', 'JUnit'],
  ['js.build_tools.npm', 'npm'],
  ['NodeJSConfigurationType', 'Node.js'],
  ['JavaScriptTestRunnerJest', 'Jest'],
  ['JavaScriptTestRunnerVitest', 'Vitest'],
  ['JavaScriptTestRunnerKarma', 'Karma'],
  ['ShConfigurationType', 'Shell Script']
])

export function getIntelliJRunConfigurationTypeLabel(type: string): string {
  return TYPE_LABELS.get(type) ?? type
}

function launchFields(element: Element, type: string): IntelliJRunFieldBinding[] {
  const field = (
    label: string,
    key: string,
    section: IntelliJRunField['section'] = 'launch',
    options?: readonly string[]
  ): FieldDefinition => ({ key, label, section, options })

  const option = (
    label: string,
    key: string,
    section?: IntelliJRunField['section'],
    options?: readonly string[]
  ) => bindIntelliJRunScalar(element, field(label, key, section, options), { option: key })
  const tagged = (
    label: string,
    key: string,
    section?: IntelliJRunField['section'],
    options?: readonly string[],
    aliases?: string[]
  ) =>
    bindIntelliJRunScalar(element, field(label, key, section, options), {
      tagged: key,
      aliases,
      preferAttribute: type === 'NodeJSConfigurationType'
    })

  const jvm = () => [
    option('VM options', 'VM_PARAMETERS'),
    option('Program arguments', 'PROGRAM_PARAMETERS'),
    option('Working directory', 'WORKING_DIRECTORY'),
    option('Use alternative JRE', 'ALTERNATIVE_JRE_PATH_ENABLED', 'advanced', [
      '',
      'true',
      'false'
    ]),
    option('Alternative JRE', 'ALTERNATIVE_JRE_PATH', 'advanced')
  ]
  const module = () =>
    bindIntelliJRunScalar(element, field('Module', 'module', 'target'), {
      tagged: 'module',
      attribute: 'name'
    })
  const interpreter = () => tagged('Node interpreter', 'node-interpreter')
  switch (type) {
    case 'SpringBootApplicationConfigurationType':
      return [
        module(),
        option('Main class', 'SPRING_BOOT_MAIN_CLASS', 'target'),
        option('Active profiles', 'ACTIVE_PROFILES', 'target'),
        ...jvm()
      ]
    case 'Application':
      return [module(), option('Main class', 'MAIN_CLASS_NAME', 'target'), ...jvm()]
    case 'JarApplication':
      return [option('Path to JAR', 'JAR_PATH', 'target'), ...jvm()]
    case 'JUnit':
      return [
        module(),
        option('Test kind', 'TEST_OBJECT', 'target', ['', 'class', 'method', 'package', 'pattern']),
        option('Test class', 'MAIN_CLASS_NAME', 'target'),
        option('Test method', 'METHOD_NAME', 'target'),
        option('Test package', 'PACKAGE_NAME', 'target'),
        bindIntelliJRunList(
          element,
          field('Test patterns', 'patterns', 'target'),
          'patterns',
          'pattern',
          'testClass'
        ),
        ...jvm()
      ]
    case 'js.build_tools.npm':
      return [
        tagged('package.json', 'package-json', 'target'),
        tagged('Command', 'command', 'target'),
        bindIntelliJRunList(element, field('Scripts', 'scripts', 'target'), 'scripts', 'script'),
        tagged('Package manager', 'package-manager'),
        interpreter(),
        tagged('Arguments', 'arguments')
      ]
    case 'NodeJSConfigurationType':
      return [
        tagged('JavaScript file', 'path-to-js-file', 'target'),
        interpreter(),
        tagged('Node parameters', 'node-parameters'),
        tagged('Application parameters', 'application-parameters'),
        tagged('Working directory', 'working-dir')
      ]
    case 'JavaScriptTestRunnerJest':
    case 'JavaScriptTestRunnerVitest': {
      const runner = type.endsWith('Vitest') ? 'vitest' : 'jest'
      return [
        tagged('Test scope', 'scope-kind', 'target', [
          '',
          'ALL',
          'DIRECTORY',
          'TEST_FILE',
          'SUITE',
          'TEST'
        ]),
        tagged('Test directory', 'test-directory', 'target'),
        tagged('Test file', 'test-file', 'target'),
        bindIntelliJRunList(
          element,
          field('Test names', 'test-names', 'target'),
          'test-names',
          'test-name'
        ),
        tagged('Configuration file', 'config-file', 'target'),
        tagged('Package directory', `${runner}-package`, 'target'),
        interpreter(),
        tagged('Node options', 'node-options'),
        tagged('Working directory', 'working-dir'),
        tagged('Test runner options', `${runner}-options`)
      ]
    }
    case 'JavaScriptTestRunnerKarma':
      return [
        tagged('Configuration file', 'config-file', 'target'),
        tagged('Karma package', 'karma-package-dir', 'target'),
        interpreter(),
        tagged('Node options', 'node-options'),
        tagged('Working directory', 'working-directory', 'launch', undefined, ['working-dir']),
        tagged('Karma options', 'karma-options')
      ]
    case 'ShConfigurationType': {
      const target =
        ideaOption(element, 'EXECUTE_SCRIPT_FILE') === 'false'
          ? bindIntelliJRunScalar(
              element,
              { ...field('Script text', 'SCRIPT_TEXT', 'target'), multiline: true },
              {
                option: 'SCRIPT_TEXT'
              }
            )
          : option('Script path', 'SCRIPT_PATH', 'target')
      return [
        target,
        option('Script options', 'SCRIPT_OPTIONS'),
        option('Working directory', 'SCRIPT_WORKING_DIRECTORY'),
        option('Interpreter path', 'INTERPRETER_PATH'),
        option('Interpreter options', 'INTERPRETER_OPTIONS')
      ]
    }
    default:
      return []
  }
}

function findConfiguration(xml: string, id: string, personal: boolean) {
  const configurations = parseIntelliJRunConfigurationElements(xml, personal)
  const matches = configurations.filter(
    (element) => intelliJRunConfigurationIdentity(element)?.id === id
  )
  if (matches.length !== 1) {
    throw new Error(
      matches.length
        ? 'The configuration file contains duplicate run configurations.'
        : 'The run configuration could not be found in the XML file. Refresh and try again.'
    )
  }
  return { element: matches[0], configurations }
}

function bindFields(element: Element): IntelliJRunFieldBinding[] {
  const { type, name } = intelliJRunConfigurationIdentity(element)!
  const identity = [
    {
      ...bindIntelliJRunScalar(
        element,
        { key: 'name', label: translate('ide.runEditor.fields.name', 'Name'), section: 'general' },
        { attribute: 'name' }
      ),
      value: name
    },
    bindIntelliJRunScalar(
      element,
      {
        key: 'folder',
        label: translate('ide.runEditor.fields.folder', 'Folder'),
        section: 'general'
      },
      {
        attribute: 'folderName',
        removeIfEmpty: true
      }
    )
  ]
  return TYPE_LABELS.has(type)
    ? [...identity, ...launchFields(element, type), ...intelliJRunEnvironmentFields(element)]
    : identity
}

export function readIntelliJRunConfigurationForm(
  xml: string,
  id: string,
  personal = false
): IntelliJRunConfigurationForm {
  const { element } = findConfiguration(xml, id, personal)
  const type = element.getAttribute('type')!
  const fields = bindFields(element).map(({ write: _write, ...field }) => ({
    ...field,
    ...(field.options && !field.options.includes(field.value)
      ? { options: [...field.options, field.value] }
      : {})
  }))
  return { typeLabel: getIntelliJRunConfigurationTypeLabel(type), fields }
}

export function patchIntelliJRunConfiguration(
  xml: string,
  id: string,
  values: Readonly<Record<string, string>>,
  personal = false
): { xml: string; id: string } {
  const { element, configurations } = findConfiguration(xml, id, personal)
  const bindings = new Map(bindFields(element).map((field) => [field.key, field]))
  const patch = new IntelliJRunXmlPatch(xml, element.ownerDocument)
  const next = element.cloneNode(false)
  if (!(next instanceof Element)) {
    throw new Error('Invalid run configuration element.')
  }

  for (const [key, input] of Object.entries(values)) {
    const field = bindings.get(key)
    if (!field) {
      throw new Error('The configuration has changed. Refresh and try again.')
    }
    const value = key === 'name' || key === 'folder' ? input.trim() : input
    if (value === field.value) {
      continue
    }
    if (field.options && !field.options.includes(value)) {
      throw new Error('The configuration contains an unsupported field value.')
    }
    if (key === 'name') {
      next.setAttribute('name', value)
    }
    field.write(patch, value)
  }

  const identity = intelliJRunConfigurationIdentity(next)
  if (!identity) {
    throw new Error('Enter a configuration name.')
  }
  if (
    identity.id !== id &&
    configurations.some((other) => intelliJRunConfigurationIdentity(other)?.id === identity.id)
  ) {
    throw new Error('A run configuration with that name already exists.')
  }
  const output = patch.render()
  findConfiguration(output, identity.id, personal)
  return { xml: output, id: identity.id }
}
