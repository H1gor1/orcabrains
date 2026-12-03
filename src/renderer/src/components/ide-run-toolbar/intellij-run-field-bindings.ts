import { xmlChild, xmlChildren } from './intellij-run-configuration-xml'
import { type IntelliJRunXmlPatch, xmlAttributeValue } from './intellij-run-xml-patch'

export type IntelliJRunField = {
  key: string
  label: string
  section: 'general' | 'target' | 'launch' | 'environment' | 'advanced'
  value: string
  options?: readonly string[]
  multiline?: boolean
  sensitive?: boolean
}

export type IntelliJRunFieldBinding = IntelliJRunField & {
  write: (patch: IntelliJRunXmlPatch, value: string) => void
}

export type FieldDefinition = Pick<
  IntelliJRunField,
  'key' | 'label' | 'section' | 'options' | 'multiline'
>

type ScalarStorage =
  | { attribute: string; removeIfEmpty?: boolean }
  | { option: string }
  | { tagged: string; attribute?: string; preferAttribute?: boolean; aliases?: string[] }

export function bindIntelliJRunScalar(
  element: Element,
  field: FieldDefinition,
  storage: ScalarStorage
): IntelliJRunFieldBinding {
  if ('attribute' in storage && !('tagged' in storage)) {
    return {
      ...field,
      value: element.getAttribute(storage.attribute) ?? '',
      write: (patch, value) =>
        patch.attribute(element, storage.attribute, value || (storage.removeIfEmpty ? null : ''))
    }
  }

  const option = 'option' in storage ? storage.option : null
  const tag = 'tagged' in storage ? storage.tagged : 'option'
  const attribute = ('tagged' in storage ? storage.attribute : undefined) ?? 'value'
  const tags = [tag, ...(('aliases' in storage && storage.aliases) || [])]
  let ambiguous = false
  const candidates = tags.flatMap((name) => {
    const children = xmlChildren(element, name).filter(
      (child) => option === null || child.getAttribute('name') === option
    )
    ambiguous ||= children.length > 1
    const child = children[0]
    if (
      option === null &&
      attribute === 'value' &&
      !child?.hasAttribute(attribute) &&
      element.hasAttribute(name)
    ) {
      return [{ element, attribute: name }]
    }
    return child ? [{ element: child, attribute }] : []
  })
  const binding =
    candidates.find((candidate) => candidate.element.getAttribute(candidate.attribute)) ??
    candidates[0]
  const value = binding?.element.getAttribute(binding.attribute) ?? ''
  return {
    ...field,
    value,
    write(patch, next) {
      if (ambiguous) {
        throw new Error('The configuration contains duplicate values for this field.')
      }
      if (binding) {
        for (const candidate of next ? [binding] : candidates) {
          patch.attribute(candidate.element, candidate.attribute, next)
        }
      } else if ('preferAttribute' in storage && storage.preferAttribute) {
        patch.attribute(element, tag, next)
      } else {
        const name = option ? ` name="${option}"` : ''
        patch.append(element, `<${tag}${name} ${attribute}="${xmlAttributeValue(next)}" />`)
      }
    }
  }
}

export function bindIntelliJRunList(
  element: Element,
  field: FieldDefinition,
  parentTag: string,
  itemTag: string,
  attribute = 'value'
): IntelliJRunFieldBinding {
  const parent = xmlChild(element, parentTag)
  const items = parent
    ? xmlChildren(parent, itemTag).filter((item) => item.hasAttribute(attribute))
    : []
  const value = items.map((item) => item.getAttribute(attribute)).join('\n')
  return {
    ...field,
    value,
    multiline: true,
    write(patch, next) {
      if (xmlChildren(element, parentTag).length > 1) {
        throw new Error('The configuration contains duplicate lists for this field.')
      }
      const values = next
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
      for (const [index, item] of items.entries()) {
        if (index < values.length) {
          patch.attribute(item, attribute, values[index])
        } else {
          patch.remove(item)
        }
      }
      const additions = values
        .slice(items.length)
        .map((entry) => `<${itemTag} ${attribute}="${xmlAttributeValue(entry)}" />`)
      if (!additions.length) {
        return
      }
      if (parent) {
        for (const addition of additions) {
          patch.append(parent, addition)
        }
      } else {
        patch.append(element, `<${parentTag}>\n  ${additions.join('\n  ')}\n</${parentTag}>`)
      }
    }
  }
}
