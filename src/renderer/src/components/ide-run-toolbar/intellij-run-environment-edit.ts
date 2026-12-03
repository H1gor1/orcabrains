import { translate } from '@/i18n/i18n'
import type { IntelliJRunFieldBinding } from './intellij-run-field-bindings'
import { ideaOption, xmlChild, xmlChildren } from './intellij-run-configuration-xml'
import { type IntelliJRunXmlPatch, xmlAttributeValue } from './intellij-run-xml-patch'

function readEnvironmentValues(value: string): Map<string, string> {
  let object: unknown
  try {
    object = JSON.parse(value || '{}')
  } catch {
    throw new Error('Enter environment variables as a JSON object with string values.')
  }
  if (!object || typeof object !== 'object' || Array.isArray(object)) {
    throw new Error('Enter environment variables as a JSON object with string values.')
  }
  const entries: [string, string][] = []
  for (const [name, entry] of Object.entries(object)) {
    if (!name || /[=\0]/.test(name) || typeof entry !== 'string') {
      throw new Error('Environment variable names must be valid and values must be strings.')
    }
    entries.push([name, entry])
  }
  return new Map(entries)
}

function environmentField(element: Element): IntelliJRunFieldBinding {
  const container = xmlChild(element, 'envs')
  const entries = (container ? xmlChildren(container, 'env') : []).flatMap((node) => {
    const name = node.getAttribute('name')
    const value = node.getAttribute('value')
    return name && !/[=\0]/.test(name) && value !== null ? [{ node, name, value }] : []
  })
  return {
    key: 'environment',
    label: translate('ide.runEditor.fields.environment', 'Environment variables (JSON)'),
    section: 'environment',
    multiline: true,
    sensitive: true,
    value: JSON.stringify(
      Object.fromEntries(entries.map(({ name, value }) => [name, value])),
      null,
      2
    ),
    write(patch, value) {
      const values = readEnvironmentValues(value)
      if (new Set(entries.map((entry) => entry.name)).size !== entries.length) {
        throw new Error('The configuration file contains duplicate environment variable names.')
      }
      for (const { node, name } of entries) {
        const next = values.get(name)
        if (next === undefined) {
          patch.remove(node)
        } else {
          patch.attribute(node, 'value', next)
          values.delete(name)
        }
      }
      const additions = Array.from(
        values,
        ([name, next]) =>
          `<env name="${xmlAttributeValue(name)}" value="${xmlAttributeValue(next)}" />`
      )
      if (container) {
        for (const addition of additions) {
          patch.append(container, addition)
        }
      } else if (additions.length) {
        patch.append(element, `<envs>\n  ${additions.join('\n  ')}\n</envs>`)
      }
    }
  }
}

type EnvFileReference = { node: Element; attribute: string; path: string }

type EnvFileStorage = {
  references: EnvFileReference[]
  append: (patch: IntelliJRunXmlPatch, paths: string[]) => void
}

function nativeEnvFileStorage(element: Element): EnvFileStorage {
  const container =
    xmlChild(element, 'envFilePaths') ??
    xmlChildren(element, 'option').find((entry) => entry.getAttribute('name') === 'envFilePaths')
  const references = Array.from(
    container?.querySelectorAll('path, envFilePath, option') ?? []
  ).flatMap((node) => {
    const attribute = node.hasAttribute('value') ? 'value' : 'path'
    const path = node.getAttribute(attribute)
    return path ? [{ node, attribute, path }] : []
  })
  return {
    references,
    append(patch, paths) {
      const sample = references.at(-1)
      const parent =
        sample?.node.parentElement ?? (container && xmlChild(container, 'list')) ?? container
      const tag = sample?.node.tagName ?? 'option'
      const attribute = sample?.attribute ?? 'value'
      const nodes = paths.map((path) => `<${tag} ${attribute}="${xmlAttributeValue(path)}" />`)
      if (parent) {
        for (const node of nodes) {
          patch.append(parent, node)
        }
      } else {
        patch.append(element, `<option name="envFilePaths">\n  ${nodes.join('\n  ')}\n</option>`)
      }
    }
  }
}

function pluginEnvFileStorage(element: Element): EnvFileStorage | null {
  const extension = xmlChildren(element, 'extension').find(
    (entry) => entry.getAttribute('name') === 'net.ashald.envfile'
  )
  if (!extension || ideaOption(extension, 'IS_ENABLED') !== 'true') {
    return null
  }
  const container = xmlChild(extension, 'ENTRIES')
  const references = (container ? xmlChildren(container, 'ENTRY') : []).flatMap((node) => {
    const path = node.getAttribute('PATH')
    const parser = node.getAttribute('PARSER')
    return path &&
      (!parser || parser === 'env') &&
      node.getAttribute('IS_ENABLED') !== 'false' &&
      node.getAttribute('IS_EXECUTABLE') !== 'true'
      ? [{ node, attribute: 'PATH', path }]
      : []
  })
  return {
    references,
    append(patch, paths) {
      const nodes = paths.map(
        (path) =>
          `<ENTRY IS_ENABLED="true" PARSER="env" IS_EXECUTABLE="false" PATH="${xmlAttributeValue(path)}" />`
      )
      if (container) {
        for (const node of nodes) {
          patch.append(container, node)
        }
      } else {
        patch.append(extension, `<ENTRIES>\n  ${nodes.join('\n  ')}\n</ENTRIES>`)
      }
    }
  }
}

function envFileKey(path: string): string {
  return path
    .replace(/\\/g, '/')
    .replace(/^\$(PROJECT_DIR|ProjectFileDir)\$\//, '')
    .replace(/^\.\//, '')
}

function envFilesField(element: Element): IntelliJRunFieldBinding {
  const native = nativeEnvFileStorage(element)
  const plugin = pluginEnvFileStorage(element)
  const destinations = plugin ? [native, plugin] : [native]
  const byPath = new Map<string, string>()
  for (const storage of destinations) {
    for (const { path } of storage.references) {
      const key = envFileKey(path)
      if (!byPath.has(key)) {
        byPath.set(key, path)
      }
    }
  }

  return {
    key: 'envFiles',
    label: translate('ide.runEditor.fields.envFiles', 'Environment files'),
    section: 'environment',
    multiline: true,
    value: [...byPath.values()].join('\n'),
    write(patch, value) {
      const next = new Map<string, string>()
      for (const raw of value.split(/\r?\n/)) {
        const path = raw.trim()
        if (path) {
          const key = envFileKey(path)
          if (next.has(key)) {
            throw new Error('Enter each environment file once.')
          }
          next.set(key, path)
        }
      }
      const removed = [...byPath.keys()].filter((key) => !next.has(key))
      const added = [...next.keys()].filter((key) => !byPath.has(key))
      const replacements = new Map(removed.map((old, index) => [old, added[index]]))
      const unmatched = added.slice(removed.length)
      const rank = new Map([...next.keys()].map((key, index) => [key, index]))
      for (const destination of destinations) {
        const retained = destination.references.flatMap((reference) => {
          const key = envFileKey(reference.path)
          const nextKey = next.has(key) ? key : replacements.get(key)
          if (nextKey === undefined) {
            patch.remove(reference.node)
            return []
          }
          const nextPath = next.get(nextKey)!
          const path = byPath.get(key) === nextPath ? reference.path : nextPath
          return [{ reference, key: nextKey, path }]
        })
        const sorted = [...retained].sort((a, b) => rank.get(a.key)! - rank.get(b.key)!)
        for (const [index, { reference }] of retained.entries()) {
          patch.attribute(reference.node, reference.attribute, sorted[index].path)
        }
      }
      const appendTo = native.references.length ? native : (plugin ?? native)
      const additions = unmatched.map((key) => next.get(key)!)
      if (additions.length) {
        appendTo.append(patch, additions)
      }
    }
  }
}

export function intelliJRunEnvironmentFields(element: Element): IntelliJRunFieldBinding[] {
  return [environmentField(element), envFilesField(element)]
}
