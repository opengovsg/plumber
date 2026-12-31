import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative, sep } from 'node:path'

// Longer signatures are written as a `typeof import(...)` query instead, which stays readable.
const MAX_SIGNATURE_LENGTH = 100
const MAX_TYPE_LENGTH = 220

// These print as types that other lint rules reject, so the mock stays untyped.
const REJECTED_TYPE_TEXT = [
  /\bany\b/,
  /\bunknown\b/,
  /\bobject\b/,
  /\bFunction\b/,
  /\{\}/,
  /\bthis\b/,
  /\.\.\./,
]

const createLanguageService = (ts, packageAbs, extraFiles) => {
  const configPath = join(packageAbs, 'tsconfig.json')

  const parsed = ts.parseJsonConfigFileContent(
    ts.readConfigFile(configPath, ts.sys.readFile).config,
    ts.sys,
    packageAbs,
  )

  const fileNames = new Set([...parsed.fileNames, ...extraFiles])

  const host = {
    getScriptFileNames: () => [...fileNames],
    getScriptVersion: () => '0',
    getScriptSnapshot: (file) =>
      existsSync(file)
        ? ts.ScriptSnapshot.fromString(readFileSync(file, 'utf8'))
        : undefined,
    getCurrentDirectory: () => packageAbs,
    getCompilationSettings: () => parsed.options,
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  }

  return ts.createLanguageService(host, ts.createDocumentRegistry())
}

/**
 * Adds `vi.fn<T>()` type parameters to the flagged mocks in one package.
 *
 * @param {object} options
 * @param {string} options.repoRoot
 * @param {string} options.packageDir Package path relative to the repo root, e.g. `packages/backend`.
 * @param {{ file: string, line: number, col: number }[]} options.sites Flagged `vi.fn` sites (repo-relative files).
 * @param {Set<string>} options.skip `file:line` sites to leave untyped.
 * @returns {{ applied: object[], untyped: object[], stats: Record<string, number> }}
 */
export const inferMockTypes = ({ repoRoot, packageDir, sites, skip }) => {
  const ts = createRequire(join(repoRoot, 'package.json'))('typescript')
  const packageAbs = join(repoRoot, packageDir)
  const srcRoot = join(packageAbs, 'src')
  const byFile = Map.groupBy(sites, (site) => join(repoRoot, site.file))
  const ls = createLanguageService(ts, packageAbs, byFile.keys())
  const program = ls.getProgram()
  const checker = program.getTypeChecker()

  // Test files import modules as '@/...' inside src and by package name from node_modules.
  const specifierFor = (file) => {
    const noExt = file.replace(/(\.d)?\.(ts|tsx|mts|cts|js|mjs)$/, '')

    if (file.startsWith(srcRoot + sep)) {
      return `@/${relative(srcRoot, noExt)
        .split(sep)
        .join('/')
        .replace(/\/index$/, '')}`
    }

    const marker = `${sep}node_modules${sep}`
    const at = file.lastIndexOf(marker)

    if (at < 0) {
      return null
    }

    const parts = file.slice(at + marker.length).split(sep)

    if (parts[0] === '@types') {
      return null
    }

    return parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0]
  }

  const isFunctionType = (type) =>
    Boolean(type) &&
    (type.flags & ts.TypeFlags.Any) === 0 &&
    type.getCallSignatures().length > 0

  const functionPart = (type) => {
    if (!type) {
      return null
    }

    const nonNullable = checker.getNonNullableType(type)

    if (!nonNullable.isUnion()) {
      return isFunctionType(nonNullable) ? nonNullable : null
    }

    const fns = nonNullable.types.filter(isFunctionType)

    return fns.length === 1 ? fns[0] : null
  }

  const followPath = (type, names, location) => {
    let current = type

    for (const name of names) {
      const prop = checker.getPropertyOfType(
        checker.getNonNullableType(current),
        name,
      )

      if (!prop) {
        return null
      }

      current = checker.getTypeOfSymbolAtLocation(prop, location)
    }

    return current
  }

  const unwrap = (node) => {
    let current = node

    while (current && ts.isParenthesizedExpression(current)) {
      current = current.parent
    }

    return current
  }

  // TypeScript gives no contextual type when the `vi.mock` overload fails to resolve, which happens
  // for most partial factories. The module (or cast) type at the property path still applies.
  const typeFromEnclosingObject = (expr) => {
    const names = []
    let node = expr

    while (
      (ts.isPropertyAssignment(node.parent) &&
        node.parent.initializer === node) ||
      (ts.isShorthandPropertyAssignment(node.parent) &&
        node.parent.name === node)
    ) {
      const { name } = node.parent

      if (!ts.isIdentifier(name) && !ts.isStringLiteral(name)) {
        return null
      }

      names.unshift(name.text)
      node = node.parent.parent
    }

    if (!ts.isObjectLiteralExpression(node) || names.length === 0) {
      return null
    }

    const holder = unwrap(node.parent)

    if (
      holder &&
      (ts.isAsExpression(holder) || ts.isSatisfiesExpression(holder))
    ) {
      let outer = holder

      while (
        ts.isAsExpression(outer.parent) ||
        ts.isParenthesizedExpression(outer.parent)
      ) {
        outer = outer.parent
      }

      const typeNode = outer.type ?? holder.type

      if (
        !typeNode ||
        [ts.SyntaxKind.UnknownKeyword, ts.SyntaxKind.AnyKeyword].includes(
          typeNode.kind,
        )
      ) {
        return null
      }

      const base = typeNode.getText()

      return {
        type: followPath(
          checker.getTypeFromTypeNode(typeNode),
          names,
          typeNode,
        ),
        query: /^[A-Za-z_$][\w$.]*$/.test(base)
          ? `${base}${names.map((n) => `['${n}']`).join('')}`
          : null,
      }
    }

    let fn = holder

    if (fn && ts.isReturnStatement(fn)) {
      fn = fn.parent

      while (fn && !ts.isFunctionLike(fn)) {
        fn = fn.parent
      }
    }

    if (
      !fn ||
      (!ts.isArrowFunction(fn) &&
        !ts.isFunctionExpression(fn) &&
        !ts.isFunctionDeclaration(fn))
    ) {
      return null
    }

    const call = fn.parent

    if (!call || !ts.isCallExpression(call) || call.arguments[1] !== fn) {
      return null
    }

    const callee = call.expression
    const [moduleArg] = call.arguments
    const isMockCall =
      ts.isPropertyAccessExpression(callee) &&
      ['mock', 'doMock'].includes(callee.name.text)
    const isDynamicImport =
      moduleArg &&
      ts.isCallExpression(moduleArg) &&
      moduleArg.expression.kind === ts.SyntaxKind.ImportKeyword
    const specifier = isDynamicImport ? moduleArg.arguments[0] : null

    if (!isMockCall || !specifier || !ts.isStringLiteral(specifier)) {
      return null
    }

    const promised = checker.getTypeAtLocation(moduleArg)

    return {
      type: followPath(
        checker.getAwaitedType(promised) ?? promised,
        names,
        specifier,
      ),
      query: `typeof import('${specifier.text}')${names.map((n) => `['${n}']`).join('')}`,
    }
  }

  const inferAt = (expr) => {
    const fromObject = typeFromEnclosingObject(expr)
    const objectType = functionPart(fromObject?.type)

    if (objectType) {
      return { type: objectType, query: fromObject.query }
    }

    if (ts.isShorthandPropertyAssignment(expr.parent)) {
      const objType = checker.getContextualType(expr.parent.parent)
      const prop =
        objType &&
        checker.getPropertyOfType(
          checker.getNonNullableType(objType),
          expr.parent.name.text,
        )
      const type = prop
        ? functionPart(checker.getTypeOfSymbolAtLocation(prop, expr.parent))
        : null

      return type ? { type, query: null } : null
    }

    const type = functionPart(checker.getContextualType(expr))

    return type ? { type, query: null } : null
  }

  // `vi.fn().mockReturnValue(x)` still has type Mock<T>, so the whole chain is the typed position.
  const chainTop = (call) => {
    let node = call

    for (;;) {
      const { parent } = node

      const isMockMethod =
        ts.isPropertyAccessExpression(parent) &&
        parent.expression === node &&
        ts.isCallExpression(parent.parent) &&
        parent.parent.expression === parent &&
        parent.name.text.startsWith('mock')

      if (isMockMethod) {
        node = parent.parent
      } else if (
        ts.isParenthesizedExpression(parent) ||
        ts.isAsExpression(parent) ||
        ts.isSatisfiesExpression(parent)
      ) {
        node = parent
      } else {
        return node
      }
    }
  }

  // Mocks declared in `vi.hoisted` or a local const get their type from where they are passed in.
  const inferFromReferences = (declName, sourceFile) => {
    for (const group of ls.findReferences(
      sourceFile.fileName,
      declName.getStart(sourceFile),
    ) ?? []) {
      for (const ref of group.references) {
        const refFile = ref.isDefinition
          ? null
          : program.getSourceFile(ref.fileName)

        if (refFile) {
          let node = ts.getTokenAtPosition(refFile, ref.textSpan.start)

          if (
            ts.isPropertyAccessExpression(node.parent) &&
            node.parent.name === node
          ) {
            node = node.parent
          }

          const found = inferAt(node)

          if (found) {
            return found
          }
        }
      }
    }

    return null
  }

  const resolvesAt = (name, location) =>
    Boolean(
      checker.resolveName(
        name,
        location,
        ts.SymbolFlags.Type | ts.SymbolFlags.Value | ts.SymbolFlags.Namespace,
        false,
      ),
    )

  const printSignature = (type, location) => {
    const flags =
      ts.TypeFormatFlags.NoTruncation |
      ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope |
      ts.TypeFormatFlags.UseFullyQualifiedType

    let unresolvedImport = false

    const text = checker
      .typeToString(type, location, flags)
      .replaceAll(/import\("([^"]+)"\)/g, (_, file) => {
        const specifier = specifierFor(
          /\.(ts|js)$/.test(file) ? file : `${file}.ts`,
        )
        unresolvedImport ||= !specifier

        return `import('${specifier}')`
      })

    if (
      unresolvedImport ||
      text.length > MAX_TYPE_LENGTH ||
      REJECTED_TYPE_TEXT.some((re) => re.test(text))
    ) {
      return null
    }

    // Every bare type name must resolve where the mock is declared, or the file stops compiling.
    const probe = ts.createSourceFile(
      'probe.ts',
      `type T = ${text}`,
      ts.ScriptTarget.Latest,
      true,
    )
    const typeParams = new Set()
    const names = []

    const visit = (node) => {
      if (ts.isTypeParameterDeclaration(node)) {
        typeParams.add(node.name.text)
      }

      if (ts.isTypeReferenceNode(node)) {
        names.push(
          ts.isIdentifier(node.typeName)
            ? node.typeName.text
            : node.typeName.left.getText(probe),
        )
      }

      ts.forEachChild(node, visit)
    }

    visit(probe)

    return names.every(
      (name) => typeParams.has(name) || resolvesAt(name, location),
    )
      ? text
      : null
  }

  const stats = {}

  const count = (reason) => {
    stats[reason] = (stats[reason] ?? 0) + 1
  }

  const applied = []
  const untyped = []

  const leaveUntyped = (site, reason) => {
    count(reason)
    const line = sourceFileText(site).split('\n')[site.line - 1]?.trim() ?? ''
    untyped.push({
      site: `${site.file}:${site.line}`,
      file: site.file,
      reason,
      code: line.slice(0, 120),
    })
  }

  const sourceFileText = (site) =>
    program.getSourceFile(join(repoRoot, site.file))?.text ?? ''

  for (const [file, fileSites] of byFile) {
    const sourceFile = program.getSourceFile(file)
    const edits = []

    for (const site of fileSites) {
      const key = `${site.file}:${site.line}`
      let call = sourceFile
        ? ts.getTokenAtPosition(
            sourceFile,
            sourceFile.getPositionOfLineAndCharacter(
              site.line - 1,
              site.col - 1,
            ),
          )
        : null

      while (
        call &&
        !(
          ts.isCallExpression(call) &&
          ts.isPropertyAccessExpression(call.expression) &&
          call.expression.name.text === 'fn'
        )
      ) {
        call = call.parent
      }

      if (skip.has(key) || !call || call.typeArguments) {
        leaveUntyped(site, skip.has(key) ? 'skipped' : 'not a vi.fn call')
        continue
      }

      const top = chainTop(call)
      const holder = top.parent
      const declName =
        (ts.isVariableDeclaration(holder) || ts.isPropertyAssignment(holder)) &&
        holder.initializer === top &&
        ts.isIdentifier(holder.name)
          ? holder.name
          : null
      let source = 'context'
      let found = inferAt(top)

      if (!found && declName) {
        source = 'references'
        found = inferFromReferences(declName, sourceFile)
      }

      if (!found && call.arguments.length === 1) {
        const impl = checker.getTypeAtLocation(call.arguments[0])
        source = 'implementation'
        found = isFunctionType(impl) ? { type: impl, query: null } : null
      }

      if (!found) {
        leaveUntyped(site, 'no type found')
        continue
      }

      let text = printSignature(found.type, call)
      const queryUsable =
        found.query &&
        (found.query.startsWith('typeof import(') ||
          resolvesAt(found.query.split(/[.[]/)[0], call))

      if ((!text || text.length > MAX_SIGNATURE_LENGTH) && queryUsable) {
        text = found.query
      }

      if (!text) {
        leaveUntyped(site, 'type not printable')
        continue
      }

      edits.push({ at: call.expression.end, text: `<${text}>` })
      applied.push({
        site: key,
        file: site.file,
        name: declName?.text ?? null,
        source,
        type: text,
      })
      count(`typed from ${source}`)
    }

    if (edits.length > 0) {
      let out = sourceFile.text

      for (const edit of edits.sort((a, b) => b.at - a.at)) {
        out = out.slice(0, edit.at) + edit.text + out.slice(edit.at)
      }

      writeFileSync(file, out)
    }
  }

  return { applied, untyped, stats }
}
