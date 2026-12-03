type XmlRange = { start: number; end: number }
type XmlElementRange = XmlRange & { openEnd: number; closeStart: number }
type XmlChange = XmlRange & { content: string }

const XML_TOKENS =
  /<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>|<\?[^]*?\?>|<\/?[^<>"']*(?:(?:"[^"]*"|'[^']*')[^<>"']*)*>/g
const XML_ATTRIBUTES = /\s+([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g
const XML_VALUE_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '"': '&quot;',
  "'": '&apos;',
  '\t': '&#9;',
  '\n': '&#10;',
  '\r': '&#13;'
}

export function xmlAttributeValue(value: string): string {
  // eslint-disable-next-line no-control-regex -- XML 1.0 permits only these character ranges.
  if (/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u.test(value)) {
    throw new Error('The configuration contains a character that XML cannot store.')
  }
  return value.replace(/[&<"'\t\n\r]/g, (character) => XML_VALUE_ESCAPES[character])
}

function indexXmlElements(xml: string, document: Document): Map<Element, XmlElementRange> {
  const elements = Array.from(document.getElementsByTagName('*'))
  const ranges = new Map<Element, XmlElementRange>()
  const stack: XmlElementRange[] = []
  let index = 0
  for (const { 0: token, index: start } of xml.matchAll(XML_TOKENS)) {
    if (token.startsWith('<?') || token.startsWith('<!')) {
      continue
    }
    if (token.startsWith('</')) {
      const range = stack.pop()
      if (!range) {
        throw new Error('The configuration file contains invalid XML.')
      }
      range.closeStart = start
      range.end = start + token.length
      continue
    }
    const element = elements[index++]
    const tagName = /^<([^\s/>]+)/.exec(token)?.[1]
    if (tagName !== element?.tagName) {
      throw new Error('The configuration file contains invalid XML.')
    }
    const end = start + token.length
    const range = { start, end, openEnd: end, closeStart: end }
    ranges.set(element, range)
    if (!token.endsWith('/>')) {
      stack.push(range)
    }
  }
  if (index !== elements.length || stack.length) {
    throw new Error('The configuration file contains invalid XML.')
  }
  return ranges
}

export class IntelliJRunXmlPatch {
  private readonly ranges: Map<Element, XmlElementRange>
  private readonly edits: XmlChange[] = []
  private readonly insertions = new Map<Element, string[]>()
  private readonly newline: string

  constructor(
    private readonly xml: string,
    document: Document
  ) {
    this.ranges = indexXmlElements(xml, document)
    this.newline = xml.includes('\r\n') ? '\r\n' : '\n'
  }

  attribute(element: Element, name: string, value: string | null): void {
    if (element.getAttribute(name) === value) {
      return
    }
    const { start, openEnd } = this.range(element)
    const opening = this.xml.slice(start, openEnd)
    const tagLength = /^<[^\s/>]+/.exec(opening)![0].length
    const encoded = value === null ? null : xmlAttributeValue(value)
    for (const attribute of opening.slice(tagLength).matchAll(XML_ATTRIBUTES)) {
      if (attribute[1] !== name) {
        continue
      }
      const attributeStart = start + tagLength + attribute.index
      const end = attributeStart + attribute[0].length
      this.edits.push(
        encoded === null
          ? { start: attributeStart, end, content: '' }
          : { start: end - attribute[2].length + 1, end: end - 1, content: encoded }
      )
      return
    }
    if (encoded !== null) {
      const insert = start + /\s*\/?>$/.exec(opening)!.index
      this.edits.push({ start: insert, end: insert, content: ` ${name}="${encoded}"` })
    }
  }

  append(parent: Element, fragment: string): void {
    const fragments = this.insertions.get(parent) ?? []
    fragments.push(fragment)
    this.insertions.set(parent, fragments)
  }

  remove(element: Element): void {
    const { start, end } = this.range(element)
    const lineStart = this.xml.lastIndexOf('\n', start - 1) + 1
    const newlineEnd = this.xml.indexOf('\n', end)
    if (
      newlineEnd !== -1 &&
      !this.xml.slice(lineStart, start).trim() &&
      !this.xml.slice(end, newlineEnd).trim()
    ) {
      this.edits.push({ start: lineStart, end: newlineEnd + 1, content: '' })
      return
    }
    this.edits.push({ start, end, content: '' })
  }

  render(): string {
    for (const [element, fragments] of this.insertions) {
      const { start, openEnd, closeStart } = this.range(element)
      const indent = this.lineIndent(start)
      const childIndent = element.firstElementChild
        ? this.lineIndent(this.range(element.firstElementChild).start)
        : ''
      const insertionIndent =
        childIndent.length > indent.length ? childIndent : indent + this.indentationUnit(element)
      const content = fragments
        .map(
          (fragment) =>
            `${insertionIndent}${fragment.replace(/\n/g, this.newline + insertionIndent)}`
        )
        .join(this.newline)
      if (this.xml.slice(openEnd - 2, openEnd) === '/>') {
        const insertion = start + /\s*\/>$/.exec(this.xml.slice(start, openEnd))!.index
        this.edits.push({
          start: insertion,
          end: openEnd,
          content: `>${this.newline}${content}${this.newline}${indent}</${element.tagName}>`
        })
      } else {
        const lineStart = this.xml.lastIndexOf('\n', closeStart - 1) + 1
        const separateLine = lineStart >= openEnd && !this.xml.slice(lineStart, closeStart).trim()
        this.edits.push(
          separateLine
            ? { start: lineStart, end: lineStart, content: content + this.newline }
            : {
                start: closeStart,
                end: closeStart,
                content: `${this.newline}${content}${this.newline}${indent}`
              }
        )
      }
    }

    this.edits.sort((a, b) => b.start - a.start || b.end - a.end)
    return this.edits.reduce(
      (xml, { start, end, content }) => xml.slice(0, start) + content + xml.slice(end),
      this.xml
    )
  }

  private lineIndent(offset: number): string {
    return /^[\t ]*/.exec(this.xml.slice(this.xml.lastIndexOf('\n', offset - 1) + 1, offset))![0]
  }

  private indentationUnit(element: Element): string {
    const parent = element.parentElement
    const indent = this.lineIndent(this.range(element).start)
    const parentIndent = parent ? this.lineIndent(this.range(parent).start) : ''
    return indent.slice(parentIndent.length) || '  '
  }

  private range(element: Element): XmlElementRange {
    return this.ranges.get(element)!
  }
}
