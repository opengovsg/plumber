const SHOEHORN = '@total-typescript/shoehorn'

const SHOEHORN_IMPORT =
  /import\s*\{(?<names>[^}]*)\}\s*from\s*'@total-typescript\/shoehorn'/u

// Vitest hoists these calls above the imports, so their callbacks cannot use an imported `fromPartial`.
const HOISTED_CALLS = new Set(['mock', 'doMock', 'hoisted'])

const unwrapParens = (ts, node) => {
  let current = node

  while (ts.isParenthesizedExpression(current)) {
    current = current.expression
  }

  return current
}

const isInsideHoistedCall = (ts, node) => {
  for (let current = node.parent; current; current = current.parent) {
    if (
      ts.isCallExpression(current) &&
      ts.isPropertyAccessExpression(current.expression) &&
      current.expression.expression.getText() === 'vi' &&
      HOISTED_CALLS.has(current.expression.name.text)
    ) {
      return true
    }
  }

  return false
}

// A partial of `null`, a literal or `undefined` is not a mock object, so these stay for `fromAny` or a manual fix.
const isNonObjectValue = (ts, value) => {
  if (value.kind === ts.SyntaxKind.NullKeyword) {
    return true
  }

  if (ts.isStringLiteralLike(value) || ts.isNumericLiteral(value)) {
    return true
  }

  return ts.isIdentifier(value) && value.text === 'undefined'
}

/** Returns the reason a chain must stay as it is, or `null` when it can become `fromPartial`. */
const skipReason = (ts, chain) => {
  const { value, type } = chain

  if (type.kind === ts.SyntaxKind.AnyKeyword) {
    return 'target is any'
  }

  if (ts.isAsExpression(value) || ts.isTypeAssertionExpression(value)) {
    return 'nested assertion chain'
  }

  if (isNonObjectValue(ts, value)) {
    return 'value is null, undefined or a literal'
  }

  if (isInsideHoistedCall(ts, chain.node)) {
    return 'inside a hoisted vi.mock or vi.hoisted callback'
  }

  return null
}

/** Finds every `value as unknown as T` chain, keyed by its 1-based `line:col`. */
const findChains = (ts, sourceFile) => {
  const chains = new Map()

  const visit = (node) => {
    if (ts.isAsExpression(node)) {
      const inner = unwrapParens(ts, node.expression)

      if (
        ts.isAsExpression(inner) &&
        inner.type.kind === ts.SyntaxKind.UnknownKeyword
      ) {
        const { line, character } = sourceFile.getLineAndCharacterOfPosition(
          node.getStart(),
        )

        const key = `${line + 1}:${character + 1}`

        // The outer chain owns the reported position when two chains start at the same column.
        if (!chains.has(key)) {
          chains.set(key, {
            node,
            value: unwrapParens(ts, inner.expression),
            type: node.type,
          })
        }
      }
    }

    ts.forEachChild(node, visit)
  }

  visit(sourceFile)

  return chains
}

const addImport = (ts, sourceFile, text) => {
  const existing = SHOEHORN_IMPORT.exec(text)

  if (existing) {
    const names = existing.groups.names
      .split(',')
      .map((n) => n.trim())
      .filter(Boolean)

    if (names.includes('fromPartial')) {
      return { text, at: 0, length: 0 }
    }

    const replacement = `import { ${[...names, 'fromPartial'].join(', ')} } from '${SHOEHORN}'`

    return {
      text:
        text.slice(0, existing.index) +
        replacement +
        text.slice(existing.index + existing[0].length),
      at: existing.index,
      length: replacement.length - existing[0].length,
    }
  }

  // Some tests import modules after their `vi.mock` calls, so the new import joins the leading import block.
  const firstNonImport = sourceFile.statements.findIndex(
    (s) => !ts.isImportDeclaration(s),
  )

  const leading =
    firstNonImport === -1
      ? sourceFile.statements
      : sourceFile.statements.slice(0, firstNonImport)

  const at = leading.length > 0 ? leading.at(-1).getEnd() : 0
  const line = `${at === 0 ? '' : '\n'}import { fromPartial } from '${SHOEHORN}'${at === 0 ? '\n' : ''}`

  return {
    text: text.slice(0, at) + line + text.slice(at),
    at,
    length: line.length,
  }
}

/**
 * Rewrites the flagged `value as unknown as T` chains in one file to `fromPartial<T>(value)`.
 *
 * @param {object} options Named arguments.
 * @param {typeof import('typescript')} options.ts The repo's TypeScript compiler API.
 * @param {string} options.fileName Absolute path, used only to pick the TS or TSX parser.
 * @param {string} options.text File contents.
 * @param {{ site: string, line: number, col: number }[]} options.sites Flagged chains in this file.
 * @param {Set<string>} options.skip Sites to leave unchanged.
 * @returns {{ text: string, applied: { site: string, startLine: number, endLine: number }[], kept: { site: string, reason: string }[] }} The new contents, the rewritten chains with their new line ranges, and the chains left unchanged with a reason.
 */
export const rewriteChains = ({ ts, fileName, text, sites, skip }) => {
  const scriptKind = fileName.endsWith('x')
    ? ts.ScriptKind.TSX
    : ts.ScriptKind.TS

  const sourceFile = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  )

  const chains = findChains(ts, sourceFile)
  const kept = []
  const targets = []

  for (const { site, line, col } of sites) {
    const chain = chains.get(`${line}:${col}`)

    const reason = chain
      ? skipReason(ts, chain)
      : 'no chain found at the reported position'

    if (reason) {
      kept.push({ site, reason })
    } else if (skip.has(site)) {
      kept.push({ site, reason: 'fromPartial does not typecheck' })
    } else {
      targets.push({
        site,
        ...chain,
        start: chain.node.getStart(),
        end: chain.node.getEnd(),
      })
    }
  }

  if (targets.length === 0) {
    return { text, applied: [], kept }
  }

  // Chains can nest inside each other's values, so the output is built recursively and records each chain's new range.
  const parts = []
  let length = 0
  const ranges = []

  const emit = (chunk) => {
    parts.push(chunk)
    length += chunk.length
  }

  const emitRange = (start, end) => {
    let cursor = start

    const topLevel = targets.filter(
      (t) =>
        t.start >= start &&
        t.end <= end &&
        !targets.some(
          (o) =>
            o !== t &&
            o.start <= t.start &&
            o.end >= t.end &&
            o.start >= start &&
            o.end <= end,
        ),
    )

    for (const target of topLevel.toSorted((a, b) => a.start - b.start)) {
      emit(text.slice(cursor, target.start))
      const newStart = length
      emit(`fromPartial<${target.type.getText()}>(`)
      emitRange(target.value.getStart(), target.value.getEnd())
      emit(')')
      ranges.push({ site: target.site, newStart, newEnd: length })
      cursor = target.end
    }

    emit(text.slice(cursor, end))
  }

  emitRange(0, text.length)

  const withImport = addImport(ts, sourceFile, parts.join(''))
  const lineOf = (offset) => withImport.text.slice(0, offset).split('\n').length

  const shift = (offset) =>
    offset >= withImport.at ? offset + withImport.length : offset

  const applied = ranges.map(({ site, newStart, newEnd }) => ({
    site,
    startLine: lineOf(shift(newStart)),
    endLine: lineOf(shift(newEnd)),
  }))

  return { text: withImport.text, applied, kept }
}
