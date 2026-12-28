import type { PlacementWithLogical } from '@chakra-ui/react'
import { createTableRenderer } from '@plumber/shared'
import type { TableRenderer } from '@plumber/shared'
import type { Editor } from '@tiptap/react'
import type { Node } from 'node-html-parser'
import {
  HTMLElement as NodeHTMLElement,
  parse,
  TextNode,
} from 'node-html-parser'
import type { FieldValues, UseFormGetValues } from 'react-hook-form'

import type { StepWithVariables, TableVariable } from '@/helpers/variables'

import {
  HEX_MODIFIER_PATTERN,
  HEX_MODIFIER_SUFFIX_REGEX,
  renderTableVariableHtml,
} from './tableVariableHtml'

export interface TableVariablePreviewData {
  columns: { id: string; name: string }[]
  // All rows, so the preview matches the full table the email sends — not the
  // truncated `sampleRows` used by the in-editor pill.
  rows: Record<string, unknown>[]
}

export interface VariableInfo {
  label: string
  testRunValue: string
  /**
   * Present only for table-type variables. Carries the structured data
   * needed to render an HTML table in the email preview (see
   * `substituteForPreview`), mirroring the backend's table rendering.
   */
  table?: TableVariablePreviewData
}

export type VariableInfoMap = Map<string, VariableInfo>

// Builds a VariableInfoMap from the bare-path-keyed (`step.<id>.<path>`,
// no braces) label/value maps used outside the live editor, e.g. AI
// Builder's read-only step preview. No table support: callers needing
// table-variable rendering should use genVariableInfoMap instead.
export const buildVariableInfoMapFromPaths = (
  labelsByPath: Map<string, string>,
  valuesByPath: Map<string, string>,
): VariableInfoMap => {
  const map: VariableInfoMap = new Map()

  for (const [path, value] of valuesByPath) {
    // Fall back to the last path segment, not the full `step.<id>.<path>`
    // string, which is what a variable chip would otherwise display.
    const lastSegment = path.split('.').pop() ?? path
    map.set(`{{${path}}}`, {
      label: labelsByPath.get(path) ?? lastSegment,
      testRunValue: value,
    })
  }

  return map
}

// Matches step variables with optional hex-encoded modifier
// Format: {{step.uuid.path}} or {{step.uuid.path|hexModifier}}
const VARIABLE_REGEX = new RegExp(
  `({{step\\.[\\da-f]{8}-(?:[\\da-f]{4}-){3}[\\da-f]{12}(?:\\.[\\da-zA-Z-_ ]+)+(?:\\|${HEX_MODIFIER_PATTERN})?}})`,
)

export const GLOBAL_VARIABLE_REGEX = new RegExp(VARIABLE_REGEX, 'g')

/**
 * Used to generate substituted string for hyperlink checking
 */
export const simpleSubstitute = (
  original: string,
  varInfo: VariableInfoMap,
  renderer: TableRenderer = createTableRenderer(),
): string =>
  original.replaceAll(GLOBAL_VARIABLE_REGEX, (match) => {
    const id = match.replace('{{', '').replace('}}', '')
    // Table variables (id ends with a `|hexModifier`) resolve to the rendered
    // HTML table, mirroring the backend's computeParameters. This keeps the
    // substituted body in sync with the test execution's dataIn so the step's
    // "set up successfully" check (matchParamsToDataIn) matches.
    const tableHtml = renderTableVariableHtml(id, varInfo, renderer)

    if (tableHtml != null) {
      return tableHtml
    }

    const varInfoForNode = varInfo.get(`{{${id}}}`)

    return varInfoForNode?.testRunValue || ''
  })

/**
 * Extracts every row's data from a table variable for the email preview.
 *
 * `tableVar.value` is the full table JSON (`{ columns, rows }`) the editor
 * stores (set via `JSON.stringify` in helpers/variables.ts), so we parse it to
 * get all rows — unlike the truncated `sampleRows` the in-editor pill uses. The
 * value is always valid JSON from that single producer, so no parse guard is
 * needed; a malformed value should surface loudly rather than silently degrade.
 */
const extractAllTableRows = (
  tableVar: TableVariable,
): Record<string, unknown>[] => {
  const parsed = JSON.parse(tableVar.value as string) as {
    rows?: { data?: Record<string, unknown> }[]
  }

  return (parsed.rows ?? []).map((row) => row?.data ?? {})
}

export const genVariableInfoMap = (
  stepsWithVariables: StepWithVariables[],
): VariableInfoMap => {
  const result: VariableInfoMap = new Map()

  for (const [stepPosition, step] of stepsWithVariables.entries()) {
    for (const variable of step.output) {
      const placeholderString = `{{${variable.name}}}`

      const label =
        variable.label ??
        variable.name.replace(`step.${step.id}.`, `step${stepPosition + 1}.`)

      const testRunValue = variable.displayedValue ?? String(variable.value)

      const entry: VariableInfo = {
        label,
        testRunValue,
      }

      if (variable.type === 'table') {
        const tableVar = variable as TableVariable
        entry.table = {
          columns: tableVar.columns,
          rows: extractAllTableRows(tableVar),
        }
      }

      result.set(placeholderString, entry)
    }
  }

  return result
}

/**
 * Note: template variable will not require varInfo since value should be empty.
 * Template variable should take the same format as a step variable
 * but using a fake step id defined in VariableBadge.tsx file
 *
 * DO NOT TRY to construct TableVariable div differently because the TableVariable id always changes when different columns are selected.
 * Instead, derive the values from the actual TableVariable in the TableVariablePill.tsx
 */
const constructVariableElement = (
  varInfo: VariableInfoMap,
  id: string,
): NodeHTMLElement => {
  const idComponents = id.split('.')
  const varInfoForNode = varInfo.get(`{{${id}}}`)
  const value = varInfoForNode?.testRunValue || ''
  const label = varInfoForNode?.label || (idComponents.at(-1) ?? '')
  // Check if this is a table variable (has hex modifier)
  const isTableVariable = new RegExp(`\\|${HEX_MODIFIER_PATTERN}$`).test(id)

  const el = new NodeHTMLElement(isTableVariable ? 'div' : 'span', {})
  // oxlint-disable-next-line unicorn/prefer-dom-node-dataset -- node-html-parser elements have no dataset property
  el.setAttribute('data-type', isTableVariable ? 'tableVariable' : 'variable')
  // oxlint-disable-next-line unicorn/prefer-dom-node-dataset -- node-html-parser elements have no dataset property
  el.setAttribute('data-id', id)
  // oxlint-disable-next-line unicorn/prefer-dom-node-dataset -- node-html-parser elements have no dataset property
  el.setAttribute('data-label', label)
  // oxlint-disable-next-line unicorn/prefer-dom-node-dataset -- node-html-parser elements have no dataset property
  el.setAttribute('data-value', value)
  el.set_content(`{{${id}}}`)

  return el
}

const substituteTemplateStringWithSpan = (
  s: string,
  varInfo: VariableInfoMap,
): Node[] => {
  const substrings = s.split(VARIABLE_REGEX)
  const nodes: Node[] = []

  for (const substring of substrings) {
    if (!VARIABLE_REGEX.test(substring)) {
      nodes.push(new TextNode(substring))
      continue
    }

    const id = substring.replace('{{', '').replace('}}', '')
    const variableElement = constructVariableElement(varInfo, id)
    nodes.push(variableElement)
  }

  return nodes
}

const recursiveSubstitute = (
  el: NodeHTMLElement,
  varInfo: VariableInfoMap,
): NodeHTMLElement => {
  // oxlint-disable-next-line unicorn/prefer-dom-node-dataset -- node-html-parser elements have no dataset property
  const dataIdAttr = el.getAttribute('data-id')
  // oxlint-disable-next-line unicorn/prefer-dom-node-dataset -- node-html-parser elements have no dataset property
  const dataTypeAttr = el.getAttribute('data-type')

  if (
    (dataTypeAttr === 'variable' || dataTypeAttr === 'tableVariable') &&
    dataIdAttr != null
  ) {
    // if node is already a variable element,
    // we should reconstruct a new element with the latest data
    return constructVariableElement(varInfo, dataIdAttr)
  }

  const newChildNodes: Node[] = []
  el.childNodes.forEach((n) => {
    if (n instanceof NodeHTMLElement) {
      newChildNodes.push(recursiveSubstitute(n, varInfo))
    } else if (n instanceof TextNode) {
      // We cannot use n.textContent here because it will unescape all HTML tags
      newChildNodes.push(
        ...substituteTemplateStringWithSpan(n.rawText, varInfo),
      )
    } else {
      newChildNodes.push(n)
    }
  })
  el.childNodes = newChildNodes

  return el
}

export const substituteOldTemplates = (
  original: string,
  varInfo: VariableInfoMap,
): string => {
  if (!original) {
    return ''
  }

  const originalElem = parse(original)
  const substitutedDom = recursiveSubstitute(originalElem, varInfo)

  return substitutedDom.outerHTML
}

/**
 * prosemirror-view 1.42+ appends stylesheet rules after inline styles, which
 * reverses CSS precedence, and throws on selectors it cannot query.
 */
const removeStyleSheets = (html: string): string => {
  const root = parse(html, {
    // The default also treats <pre> and <noscript> as text, which hides
    // stylesheets that the browser still applies.
    blockTextElements: { script: true, style: true },
  })

  const styleSheets = root.querySelectorAll('style')

  // Serializing repairs malformed HTML, so skip it when nothing changes.
  if (styleSheets.length === 0) {
    return html
  }

  for (const styleSheet of styleSheets) {
    styleSheet.remove()
  }

  return root.outerHTML
}

export const transformPastedHtml = (
  html: string,
  varInfo: VariableInfoMap,
): string => substituteOldTemplates(removeStyleSheets(html), varInfo)

/**
 * Renders RichTextEditor HTML to plain final-form HTML, suitable for feeding
 * into an email preview pipeline.
 *
 * - Variable spans are replaced with their resolved value: prefer the entry in
 *   `varInfo`, fall back to the node's own `data-value` attribute (kept current
 *   by `recursiveSubstitute`).
 * - Table-variable nodes are rendered as an HTML table from the resolved table
 *   data in `varInfo` (mirroring the email), falling back to the resolved text
 *   value if the table can't be rendered.
 * - Legacy `{{step.…}}` patterns remaining in plain text nodes are resolved
 *   via `simpleSubstitute`.
 */
export const substituteForPreview = (
  html: string,
  varInfo: VariableInfoMap,
): string => {
  if (!html) {
    return ''
  }

  const root = parse(html)
  const renderer = createTableRenderer()

  const processChildren = (parent: NodeHTMLElement): void => {
    const newChildren: Node[] = []

    for (const child of parent.childNodes) {
      if (child instanceof NodeHTMLElement) {
        // oxlint-disable-next-line unicorn/prefer-dom-node-dataset -- node-html-parser elements have no dataset property
        const dataType = child.getAttribute('data-type')
        // oxlint-disable-next-line unicorn/prefer-dom-node-dataset -- node-html-parser elements have no dataset property
        const dataId = child.getAttribute('data-id')

        if (dataType === 'tableVariable' && dataId != null) {
          const tableHtml = renderTableVariableHtml(dataId, varInfo, renderer)

          if (tableHtml != null) {
            newChildren.push(...parse(tableHtml).childNodes)
            continue
          }

          // Couldn't render a table: fall back to the resolved text value.
          const basePath = dataId.replace(HEX_MODIFIER_SUFFIX_REGEX, '')
          const fromMap = varInfo.get(`{{${basePath}}}`)?.testRunValue
          // oxlint-disable-next-line unicorn/prefer-dom-node-dataset -- node-html-parser elements have no dataset property
          const fallback = child.getAttribute('data-value') ?? ''
          newChildren.push(new TextNode(fromMap ?? fallback))
          continue
        }

        if (dataType === 'variable' && dataId != null) {
          const fromMap = varInfo.get(`{{${dataId}}}`)?.testRunValue
          // oxlint-disable-next-line unicorn/prefer-dom-node-dataset -- node-html-parser elements have no dataset property
          const fallback = child.getAttribute('data-value') ?? ''
          newChildren.push(new TextNode(fromMap ?? fallback))
          continue
        }

        processChildren(child)
        newChildren.push(child)
      } else if (child instanceof TextNode) {
        newChildren.push(
          new TextNode(simpleSubstitute(child.rawText, varInfo, renderer)),
        )
      } else {
        newChildren.push(child)
      }
    }

    parent.childNodes = newChildren
  }

  processChildren(root)

  return root.outerHTML
}

export const getPopoverPlacement = (
  editor: Editor | null,
): PlacementWithLogical => {
  if (typeof window === 'undefined' || editor == null) {
    return 'bottom-start'
  }

  const editorElement = editor?.view.dom as HTMLElement

  if (!editorElement) {
    return 'bottom-start'
  }

  const rect = editorElement.getBoundingClientRect()
  const spaceBelow = window.innerHeight - rect.bottom
  const spaceAbove = rect.top

  // If there's more space above than below, show the popover above
  return spaceAbove > spaceBelow ? 'top-start' : 'bottom-start'
}

export const checkAutoFocus = (
  name: string,
  getValues: UseFormGetValues<FieldValues>,
  autoFocusProp?: boolean,
) => {
  const pathParts = name.split('.')
  const fieldParentPath = pathParts.slice(0, -1).join('.')
  const rowData = getValues(fieldParentPath)
  const isNewRow = rowData?.isNew

  return { shouldAutoFocus: isNewRow && autoFocusProp, isNewRow, rowData }
}

// Add scrolling behavior for single-line mode
export const singleLineEditorScroll = (editor: Editor) => {
  if (!editor) {
    return
  }

  const singleLineEditor = editor.view.dom.closest(
    '.single-line-editor',
  ) as HTMLElement

  if (singleLineEditor) {
    // Get the current cursor position
    const { pos } = editor.state.selection.$head
    let targetVariable = findClosestVariableNode(editor, pos, singleLineEditor)

    // If we still haven't found it, fall back to the last variable
    if (!targetVariable) {
      const variables = [
        ...singleLineEditor.querySelectorAll('.node-variable'),
      ] as HTMLElement[]

      if (variables.length > 0) {
        targetVariable = variables.at(-1) ?? null
      }
    }

    // Scroll to the target variable if found
    if (targetVariable) {
      scrollVariableIntoView(targetVariable, singleLineEditor)
    }
  }
}

export const findClosestVariableNode = (
  editor: Editor,
  pos: number,
  container: HTMLElement,
): HTMLElement | null => {
  for (let offset = -1; offset <= 1; offset++) {
    const checkPos = Math.max(0, pos + offset)
    const domInfo = editor.view.domAtPos(checkPos)
    const node = domInfo.node as HTMLElement

    if (node.classList?.contains('node-variable')) {
      return node
    }

    const prevSibling = node.previousElementSibling as HTMLElement

    if (prevSibling?.classList?.contains('node-variable')) {
      return prevSibling
    }

    const nextSibling = node.nextElementSibling as HTMLElement

    if (nextSibling?.classList?.contains('node-variable')) {
      return nextSibling
    }
  }

  // Fallback: last variable in the container
  const variables = container.querySelectorAll('.node-variable')

  return variables.item(variables.length - 1) as HTMLElement | null
}

export const scrollVariableIntoView = (
  target: HTMLElement,
  container: HTMLElement,
) => {
  const targetDiv = target
  const containerWidth = container.clientWidth

  const scrollLeft =
    targetDiv.offsetLeft - containerWidth + targetDiv.offsetWidth + 20

  container.scrollTo({
    left: Math.max(0, scrollLeft),
    behavior: 'smooth',
  })
}

export const removeProblematicWhitespace = (text: string): string => {
  if (!text) {
    return ''
  }

  return (
    text
      // Remove zero-width spaces
      .replaceAll(/(\u200B|\uFEFF|\u200C|\u200D|\u200E)/g, '')
      // Replace non-breaking space with regular space
      .replaceAll('\u00A0', ' ')
      // Remove null character that breaks DB/JSON
      // oxlint-disable-next-line no-control-regex
      .replaceAll('\0', '')
  )
}
