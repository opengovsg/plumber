import fs from 'node:fs'
import path from 'node:path'

import ts from 'typescript'

export const SRC_DIR = path.resolve(__dirname, '../../..')

const resolveImport = (fromFile: string, specifier: string): string | null => {
  let basePath: string

  if (specifier.startsWith('@/')) {
    basePath = path.join(SRC_DIR, specifier.slice(2))
  } else if (specifier.startsWith('.')) {
    basePath = path.resolve(path.dirname(fromFile), specifier)
  } else {
    return null
  }

  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    path.join(basePath, 'index.ts'),
  ]

  return (
    candidates.find(
      (candidate) =>
        /\.tsx?$/u.test(candidate) &&
        fs.existsSync(candidate) &&
        fs.statSync(candidate).isFile(),
    ) ?? null
  )
}

export const collectReachableFiles = (entryFile: string): Set<string> => {
  const reached = new Set<string>([entryFile])
  const queue = [entryFile]

  while (queue.length > 0) {
    const file = queue.pop() as string

    const { importedFiles } = ts.preProcessFile(
      fs.readFileSync(file, 'utf-8'),
      true,
      true,
    )

    for (const { fileName } of importedFiles) {
      const resolved = resolveImport(file, fileName)

      if (resolved && !reached.has(resolved)) {
        reached.add(resolved)
        queue.push(resolved)
      }
    }
  }

  return reached
}
