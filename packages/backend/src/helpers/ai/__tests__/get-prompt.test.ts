import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { TextPromptClient } from '@langfuse/client'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import appConfig from '@/config/app'
import type { LangfuseProject } from '@/helpers/langfuse'
import { getLangfuseClient } from '@/helpers/langfuse'
import { logger } from '@/helpers/logger'
import { errorOnUnhandledInternetRequest } from '@/test/msw/unhandled-frame'

import { getPrompt, PROMPTS_REPO_DIR } from '../get-prompt'

const langfusePromptResponse = (name: string) => ({
  name,
  version: 1,
  prompt: 'from langfuse',
  type: 'text' as const,
  config: {},
  labels: ['production'],
  tags: [],
})

const langfusePrompt = (name: string) =>
  new TextPromptClient(langfusePromptResponse(name), false)

const langfuseServer = setupServer(
  http.get(
    `${appConfig.pair.rome.baseUrl}/api/public/v2/prompts/:name`,
    ({ params }) =>
      HttpResponse.json(langfusePromptResponse(String(params.name))),
  ),
)

const spyOnPromptGet = (project: LangfuseProject) =>
  vi.spyOn(getLangfuseClient(project).prompt, 'get')

const spyOnWarn = () => vi.spyOn(logger, 'warn').mockReturnValue(logger)

const originalIsDev = appConfig.isDev

describe(getPrompt, () => {
  let tempRoot: string
  let promptsRepoDir: string
  let promptGet: ReturnType<typeof spyOnPromptGet>
  let warn: ReturnType<typeof spyOnWarn>

  const writePromptFiles = async (
    folder: string,
    files: Record<string, string>,
  ) => {
    const dir = path.join(promptsRepoDir, folder)

    await mkdir(dir, { recursive: true })
    await Promise.all(
      Object.entries(files).map(([name, content]) =>
        writeFile(path.join(dir, name), content),
      ),
    )
  }

  beforeAll(() => {
    langfuseServer.listen({
      onUnhandledFrame: (unhandled) =>
        errorOnUnhandledInternetRequest(unhandled),
    })
  })

  beforeEach(async () => {
    appConfig.isDev = true
    delete process.env.AI_BUILDER_PROMPT_SOURCE
    tempRoot = await mkdtemp(path.join(tmpdir(), 'plumber-get-prompt-'))
    promptsRepoDir = path.join(tempRoot, 'prompts')
    promptGet = spyOnPromptGet('aiBuilder')
    warn = spyOnWarn()
  })

  afterEach(async () => {
    appConfig.isDev = originalIsDev
    delete process.env.AI_BUILDER_PROMPT_SOURCE
    await rm(tempRoot, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  afterAll(() => {
    langfuseServer.close()
  })

  it('reads the newest local version in dev', async () => {
    await writePromptFiles('aiBuilder/skills/form', {
      'v9.md': 'version 9 text',
      'v10.md': 'version 10 text',
      'v10.meta.json': '{}',
      'v2.md': 'version 2 text',
    })

    const prompt = await getPrompt(
      'skills/form',
      'aiBuilder',
      'production',
      promptsRepoDir,
    )

    expect(prompt).toStrictEqual(
      new TextPromptClient(
        {
          name: 'skills/form',
          version: 10,
          prompt: 'version 10 text',
          config: {},
          labels: ['local'],
          tags: [],
          type: 'text',
        },
        true,
      ),
    )
    expect(promptGet).not.toHaveBeenCalled()
  })

  it('reads the prompts repo clone when no prompts folder is passed', async () => {
    const prompt = await getPrompt('no-such-prompt', 'aiBuilder')

    expect(prompt).toStrictEqual(langfusePrompt('no-such-prompt'))
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(
        `No local prompt versions in ${path.join(PROMPTS_REPO_DIR, 'aiBuilder', 'no-such-prompt')}.`,
      ),
      { promptName: 'no-such-prompt', project: 'aiBuilder' },
    )
  })

  it.each([
    ['the folder is missing', 'missing-folder', () => Promise.resolve()],
    [
      'the folder has no text versions',
      'chat-only',
      () =>
        writePromptFiles('aiBuilder/chat-only', {
          'v3.json': '[]',
          'v3.meta.json': '{}',
        }),
    ],
  ])(
    'warns and falls back to Langfuse when %s',
    async (_, promptName, arrange) => {
      await arrange()

      const prompt = await getPrompt(
        promptName,
        'aiBuilder',
        'production',
        promptsRepoDir,
      )

      expect(prompt).toStrictEqual(langfusePrompt(promptName))
      expect(promptGet).toHaveBeenCalledWith(promptName, {
        label: 'production',
      })
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('pnpm run prompts:clone'),
        expect.anything(),
      )
    },
  )

  it('warns once per prompt, not on every request', async () => {
    const pairActionPromptGet = spyOnPromptGet('pairAction')

    await getPrompt('warn-once', 'aiBuilder', undefined, promptsRepoDir)
    await getPrompt('warn-once', 'aiBuilder', undefined, promptsRepoDir)
    await getPrompt('warn-once', 'pairAction', undefined, promptsRepoDir)

    expect(warn).toHaveBeenCalledTimes(2)
    expect(promptGet).toHaveBeenCalledTimes(2)
    expect(pairActionPromptGet).toHaveBeenCalledOnce()
  })

  it('rethrows read errors other than a missing folder', async () => {
    // A file where the prompt folder should be makes readdir fail with ENOTDIR.
    await writePromptFiles('aiBuilder', { chat: '' })

    await expect(
      getPrompt('chat', 'aiBuilder', undefined, promptsRepoDir),
    ).rejects.toThrow('ENOTDIR')
  })

  it.each([
    [
      'the prompt name escapes the prompts folder',
      async () => {
        await writePromptFiles('../secrets', { 'v1.md': 'local text' })

        return '../../secrets'
      },
    ],
    [
      'AI_BUILDER_PROMPT_SOURCE is langfuse',
      async () => {
        await writePromptFiles('aiBuilder/chat', { 'v1.md': 'local text' })
        process.env.AI_BUILDER_PROMPT_SOURCE = 'langfuse'

        return 'chat'
      },
    ],
    [
      'the app is not in dev',
      async () => {
        await writePromptFiles('aiBuilder/chat', { 'v1.md': 'local text' })
        appConfig.isDev = false

        return 'chat'
      },
    ],
  ])('skips local prompts when %s', async (_, arrange) => {
    const promptName = await arrange()

    const prompt = await getPrompt(
      promptName,
      'aiBuilder',
      undefined,
      promptsRepoDir,
    )

    expect(prompt).toStrictEqual(langfusePrompt(promptName))
  })
})
