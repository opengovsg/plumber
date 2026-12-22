import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

import { TextPromptClient } from '@langfuse/client'

import appConfig from '@/config/app'
import type { LangfuseProject } from '@/helpers/langfuse'
import { getLangfuseClient } from '@/helpers/langfuse'
import logger from '@/helpers/logger'

// The clone of the plumber-prompts repo, not the PROMPTS.md doc next to it.
export const PROMPTS_REPO_DIR = path.resolve(
  __dirname,
  '../../../../../tools/langfuse/prompts',
)

/**
 * Lets devs iterate on prompts without creating Langfuse versions.
 * Set AI_BUILDER_PROMPT_SOURCE=langfuse to test the real Langfuse prompt locally.
 */
const shouldUseLocalPrompt = (): boolean =>
  appConfig.isDev && process.env.AI_BUILDER_PROMPT_SOURCE !== 'langfuse'

// IMPORTANT: tools/langfuse/lib/prompt-files.mjs writes versions with the same names.
const VERSION_FILE = /^v(\d+)\.md$/u

const getLocalPromptDir = (
  promptName: string,
  project: LangfuseProject,
  promptsRepoDir: string,
): string | null => {
  const projectDir = path.join(promptsRepoDir, project)
  const promptDir = path.resolve(projectDir, promptName)
  // path.resolve follows "..", so a crafted name can still leave the folder.
  const fromProject = path.relative(projectDir, promptDir)

  if (
    fromProject === '' ||
    fromProject === '..' ||
    fromProject.startsWith(`..${path.sep}`) ||
    path.isAbsolute(fromProject)
  ) {
    return null
  }

  return promptDir
}

const findNewestVersion = async (promptDir: string): Promise<number | null> => {
  let files: string[]

  try {
    files = await readdir(promptDir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }

    return null
  }

  const versions = files.flatMap((file) => {
    const match = VERSION_FILE.exec(file)

    return match ? [Number(match[1])] : []
  })

  return versions.length > 0 ? Math.max(...versions) : null
}

/**
 * Serves the newest version file, which is the dev's draft while they edit one.
 */
// Devs who never cloned the prompts repo would otherwise see this warning on every request.
const warnedMissingPrompts = new Set<string>()

const getLocalPrompt = async (
  promptName: string,
  project: LangfuseProject,
  promptsRepoDir: string,
): Promise<TextPromptClient | null> => {
  const promptDir = getLocalPromptDir(promptName, project, promptsRepoDir)

  if (!promptDir) {
    return null
  }

  const version = await findNewestVersion(promptDir)

  if (version === null) {
    const key = `${project}/${promptName}`

    if (warnedMissingPrompts.has(key)) {
      return null
    }

    warnedMissingPrompts.add(key)
    logger.warn(
      `No local prompt versions in ${promptDir}. Falling back to Langfuse. Run "pnpm run prompts:clone" to read prompts from the prompts repo.`,
      { promptName, project },
    )

    return null
  }

  const content = await readFile(
    path.join(promptDir, `v${version}.md`),
    'utf-8',
  )

  // isFallback marks the prompt as local. promptTelemetryMetadata uses it to skip prompt linking.
  return new TextPromptClient(
    {
      name: promptName,
      version,
      prompt: content,
      config: {},
      labels: ['local'],
      tags: [],
      type: 'text',
    },
    true,
  )
}

export const getPrompt = async (
  promptName: string,
  project: LangfuseProject,
  version?: string,
  promptsRepoDir = PROMPTS_REPO_DIR,
) => {
  if (shouldUseLocalPrompt()) {
    const localPrompt = await getLocalPrompt(
      promptName,
      project,
      promptsRepoDir,
    )

    if (localPrompt) {
      return localPrompt
    }
  }

  const client = getLangfuseClient(project)

  const prompt = await client.prompt.get(
    promptName,
    version ? { label: version } : undefined,
  )

  return prompt
}
