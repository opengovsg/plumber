/**
 * Starts, checks and stops this worktree's `dev:sample-env` server for agents.
 *
 * Each command works from a fresh shell, so agents need not keep PIDs or log paths between tool calls.
 */
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  watch,
  writeFileSync,
  writeSync,
} from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'

import {
  fail,
  getWorktreePorts,
  isPortInUse,
  readWorktreeGitDir,
} from './dev-env-utils.mjs'

const repoRoot = path.join(import.meta.dirname, '..')
const tmpDir = path.join(repoRoot, 'tmp')
const logPath = path.join(tmpDir, 'plumber-dev.log')
const previousLogPath = `${logPath}.1`
const statePath = path.join(tmpDir, 'sample-dev-server.json')
const readyPath = path.join(tmpDir, 'sample-dev-server.ready')
const READY_TIMEOUT_MS = 180_000
const STOP_TIMEOUT_MS = 20_000
// Two files of this size are kept, so a forgotten server never holds more than 20MB of log.
const LOG_MAX_BYTES = 10 * 1024 * 1024
const CHECK_INTERVAL_MS = 15_000
const DEFAULT_IDLE_MINUTES = 180
const USAGE =
  'usage: node scripts/sample-dev-server.mjs start | status | stop | email | otp <email>'

// Agents parse these lines from stdout.
function out(line) {
  // oxlint-disable-next-line no-console
  console.log(line)
}

function readLog() {
  return [previousLogPath, logPath]
    .filter((file) => existsSync(file))
    .map((file) => stripVTControlCharacters(readFileSync(file, 'utf8')))
    .join('')
}

async function isPortTaken(port) {
  const results = await Promise.all(
    ['127.0.0.1', '::1'].map((host) => isPortInUse(port, host)),
  )
  return results.some(Boolean)
}

// A start time plus command line pins the process, so a recycled PID never matches.
function describeProcess(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return undefined
  }
  // A fixed zone and locale keep lstart stable across shells. -ww stops truncation.
  const result = spawnSync(
    'ps',
    ['-ww', '-o', 'lstart=,command=', '-p', String(pid)],
    { encoding: 'utf8', env: { ...process.env, TZ: 'UTC', LC_ALL: 'C' } },
  )
  if (result.error || result.stderr.trim()) {
    throw new Error(
      `cannot inspect processes with ps. ${result.error?.message ?? result.stderr.trim()}`,
    )
  }
  return result.stdout.trim() || undefined
}

function readState() {
  return existsSync(statePath)
    ? JSON.parse(readFileSync(statePath, 'utf8'))
    : undefined
}

function writeState(state, flag = 'w') {
  writeFileSync(statePath, `${JSON.stringify(state)}\n`, { flag })
}

// Drops the state file only if it still belongs to this run.
function clearState(runId) {
  if (readState()?.runId === runId) {
    rmSync(statePath, { force: true })
  }
}

// The ready file proves this run booted. The live ports catch a backend that crashed after a later edit.
async function isReady({ runId, backendPort, frontendPort }) {
  const readyRunId = existsSync(readyPath)
    ? readFileSync(readyPath, 'utf8').trim()
    : undefined
  return (
    readyRunId === runId &&
    (await isPortTaken(backendPort)) &&
    (await isPortTaken(frontendPort))
  )
}

async function arePortsBusy({ backendPort, frontendPort }) {
  return (await isPortTaken(backendPort)) || (await isPortTaken(frontendPort))
}

/**
 * Reads the worktree's server state and drops records whose processes are gone.
 *
 * IMPORTANT: a failed stop keeps its record while the ports stay busy, so no command reports the server gone too early.
 */
async function classify() {
  const state = readState()
  if (!state) {
    return { phase: 'none' }
  }
  if (state.stopFailed) {
    if (await arePortsBusy(state)) {
      return { phase: 'stop-incomplete', state }
    }
  } else if (state.pid) {
    if (describeProcess(state.pid) === state.process) {
      return { phase: (await isReady(state)) ? 'running' : 'starting', state }
    }
  } else if (describeProcess(state.claimant) === state.claimantProcess) {
    return { phase: 'claimed', state }
  }
  clearState(state.runId)
  return { phase: 'none' }
}

function printUrls({ backendPort, frontendPort }) {
  out(`backend http://localhost:${backendPort}`)
  out(`frontend http://localhost:${frontendPort}`)
}

async function getLinkedWorktreePorts() {
  const ports = await getWorktreePorts()
  if (!ports.DEV_BACKEND_PORT) {
    fail(
      'this is the main checkout. Its ports belong to the human dev server. Use a linked worktree.',
    )
  }
  return {
    backendPort: Number(ports.DEV_BACKEND_PORT),
    frontendPort: Number(ports.DEV_FRONTEND_PORT),
  }
}

async function waitFor(check, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) {
      return true
    }
    await sleep(500)
  }
  return false
}

// Waits for the run that owns the state file to become ready.
async function waitForRun(runId) {
  return waitFor(async () => {
    const { phase, state } = await classify()
    if (
      state?.runId !== runId ||
      !['claimed', 'starting', 'running'].includes(phase)
    ) {
      throw new Error(`the server exited during start. See ${logPath}.`)
    }
    return phase === 'running'
  }, READY_TIMEOUT_MS)
}

async function start() {
  // Fails before anything launches when this shell cannot inspect processes.
  describeProcess(process.pid)

  const current = await classify()
  if (current.phase === 'stop-incomplete') {
    fail('a previous stop left the ports in use. Ask the user.')
  }
  if (current.phase !== 'none') {
    if (!(await waitForRun(current.state.runId))) {
      fail(`the running server is not ready. See ${logPath}.`)
    }
    out('already running')
    printUrls(current.state)
    return
  }

  const ports = await getLinkedWorktreePorts()
  // Docker starts here, only when an agent runs the app.
  const services = spawnSync(
    process.execPath,
    ['scripts/ensure-dev-services.mjs'],
    { cwd: repoRoot, stdio: ['ignore', 2, 2] },
  )
  if (services.status !== 0) {
    process.exit(1)
  }
  for (const port of [ports.backendPort, ports.frontendPort]) {
    if (await isPortTaken(port)) {
      fail(
        `port ${port} is in use by a process this script did not start. Ask the user before stopping it.`,
      )
    }
  }

  // Claim the worktree before touching the log, so a concurrent start cannot clobber this run.
  mkdirSync(tmpDir, { recursive: true })
  const runId = randomBytes(8).toString('hex')
  const claim = {
    runId,
    claimant: process.pid,
    claimantProcess: describeProcess(process.pid),
    ...ports,
  }
  try {
    writeState(claim, 'wx')
  } catch (error) {
    fail(
      error.code === 'EEXIST'
        ? 'another start is in progress in this worktree.'
        : error.message,
    )
  }

  // The supervisor outlives this shell, so it owns the log and stops the server when nobody uses it.
  const child = spawn(
    process.execPath,
    [import.meta.filename, 'supervise', runId],
    { cwd: repoRoot, detached: true, stdio: 'ignore' },
  )
  child.unref()

  try {
    const signature = describeProcess(child.pid)
    if (!signature) {
      throw new Error('could not record the server process.')
    }
    writeState({ ...claim, pid: child.pid, process: signature })
  } catch (error) {
    if (child.pid) {
      process.kill(-child.pid, 'SIGTERM')
    }
    clearState(runId)
    fail(error.message)
  }

  if (!(await waitForRun(runId))) {
    await stopRun(runId)
    fail(
      `the server was not ready after ${READY_TIMEOUT_MS / 1000}s. See ${logPath}.`,
    )
  }
  printUrls(ports)
}

async function status() {
  const { phase, state } = await classify()
  const labels = {
    none: 'not running',
    claimed: 'not ready',
    starting: 'not ready',
    running: 'running',
    'stop-incomplete': 'stop incomplete, ports still in use',
  }
  out(labels[phase])
  if (state) {
    printUrls(state)
  }
}

/**
 * SIGKILLs a process and every descendant.
 *
 * IMPORTANT: turbo runs each task in its own process group, so a group kill misses them. The tree is read before any kill, while parents still link to their children.
 */
function killTree(rootPid) {
  const result = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], {
    encoding: 'utf8',
  })
  const childrenOf = new Map()
  for (const line of result.stdout.trim().split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number)
    if (!childrenOf.has(ppid)) {
      childrenOf.set(ppid, [])
    }
    childrenOf.get(ppid).push(pid)
  }
  const tree = [rootPid]
  for (const pid of tree) {
    tree.push(...(childrenOf.get(pid) ?? []))
  }
  for (const pid of tree) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // The process already exited.
    }
  }
}

// Stops one run, so a timed-out start never touches a newer server.
async function stopRun(runId) {
  const { phase, state } = await classify()
  if (state?.runId !== runId) {
    return
  }
  if (phase === 'claimed') {
    fail('a start is in progress. Run stop again once it finishes.')
  }

  if (phase === 'starting' || phase === 'running') {
    process.kill(state.pid, 'SIGTERM')
    const isGone = () => describeProcess(state.pid) !== state.process
    // The supervisor gives turbo STOP_TIMEOUT_MS before it kills the tree itself.
    if (!(await waitFor(isGone, STOP_TIMEOUT_MS * 2))) {
      killTree(state.pid)
    }
  }

  if (
    !(await waitFor(async () => !(await arePortsBusy(state)), STOP_TIMEOUT_MS))
  ) {
    writeState({ ...state, stopFailed: true })
    fail(
      `ports ${state.backendPort} and ${state.frontendPort} are still in use after stopping. Ask the user.`,
    )
  }
  clearState(runId)
}

async function stop() {
  const { phase, state } = await classify()
  if (phase === 'none') {
    out('not running')
    return
  }
  await stopRun(state.runId)
  out('stopped')
}

function email() {
  out(`agent-${randomBytes(6).toString('hex')}@open.gov.sg`)
}

async function otp(address) {
  if (!address) {
    fail(USAGE)
  }
  // The backend prints the OTP about 100 ms after the request.
  const prefix = `OTP for ${address}: `
  for (let attempt = 0; attempt < 10; attempt++) {
    const line = readLog()
      .split('\n')
      .findLast((text) => text.includes(prefix))
    if (line) {
      out(line.slice(line.indexOf(prefix) + prefix.length).trim())
      return
    }
    await sleep(500)
  }
  fail(`no OTP for ${address} in ${logPath}. Request one first.`)
}

function createLogWriter() {
  rmSync(previousLogPath, { force: true })
  let fd = openSync(logPath, 'w')
  let size = 0
  return (chunk) => {
    try {
      if (size + chunk.length > LOG_MAX_BYTES) {
        closeSync(fd)
        renameSync(logPath, previousLogPath)
        fd = openSync(logPath, 'w')
        size = 0
      }
      writeSync(fd, chunk)
      size += chunk.length
    } catch {
      // The worktree was removed. The next check stops the server.
    }
  }
}

// New connection pairs mean requests. A long-lived socket, such as Vite's HMR socket in a forgotten tab, does not count.
function listConnections(ports) {
  const result = spawnSync(
    'lsof',
    [
      '-nP',
      '-sTCP:ESTABLISHED',
      '-Fn',
      ...ports.map((port) => `-iTCP:${port}`),
    ],
    { encoding: 'utf8' },
  )
  if (result.error) {
    return undefined
  }
  return new Set(
    result.stdout.split('\n').filter((line) => line.startsWith('n')),
  )
}

function watchSources(onChange) {
  const packagesDir = path.join(repoRoot, 'packages')
  return readdirSync(packagesDir)
    .map((name) => path.join(packagesDir, name, 'src'))
    .filter((dir) => existsSync(dir))
    .map((dir) =>
      watch(dir, { recursive: true }, onChange).on('error', () => {}),
    )
}

/**
 * Runs the server for one start and stops it when the worktree is removed or nobody uses it for a while.
 *
 * Handles servers that agents forget to stop, since nothing else outlives the agent's shell.
 */
async function supervise(runId) {
  const state = readState()
  if (state?.runId !== runId) {
    return
  }
  const gitDir = readWorktreeGitDir()
  const idleMinutes = Number(
    process.env.SAMPLE_DEV_SERVER_IDLE_MINUTES ?? DEFAULT_IDLE_MINUTES,
  )
  const writeLog = createLogWriter()
  const note = (message) =>
    writeLog(Buffer.from(`[sample-dev-server] ${message}\n`))

  const child = spawn(
    process.execPath,
    [
      'scripts/with-sample-env.mjs',
      process.execPath,
      'node_modules/turbo/bin/turbo',
      'watch',
      'dev',
      'worker',
      '--continue',
    ],
    { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] },
  )

  const markers = new Set([
    `Server is listening on ${state.backendPort}`,
    `Local:   http://localhost:${state.frontendPort}/`,
  ])
  let tail = ''
  const onOutput = (chunk) => {
    writeLog(chunk)
    if (markers.size === 0) {
      return
    }
    // Keeps a tail, so a marker split across two chunks still matches.
    const text = tail + chunk.toString('utf8')
    tail = text.slice(-1000)
    const plain = stripVTControlCharacters(text)
    for (const marker of markers) {
      if (plain.includes(marker)) {
        markers.delete(marker)
      }
    }
    if (markers.size === 0) {
      writeFileSync(readyPath, `${runId}\n`)
    }
  }
  child.stdout.on('data', onOutput)
  child.stderr.on('data', onOutput)

  let lastActivityAt = Date.now()
  let seenConnections = new Set()
  let checksIdle = idleMinutes > 0
  const watchers = watchSources(() => {
    lastActivityAt = Date.now()
  })

  let stopping = false
  const shutdown = async (reason) => {
    if (stopping) {
      return
    }
    stopping = true
    note(`stopping: ${reason}`)
    // with-sample-env relays SIGTERM, so turbo shuts its tasks down cleanly.
    child.kill('SIGTERM')
    const hasExited = () => child.exitCode !== null || child.signalCode !== null
    if (!(await waitFor(hasExited, STOP_TIMEOUT_MS))) {
      killTree(child.pid)
    }
  }

  const timer = setInterval(() => {
    const worktreeExists =
      existsSync(path.join(repoRoot, '.git')) && existsSync(gitDir)
    if (!worktreeExists) {
      shutdown('the worktree was removed')
      return
    }
    if (!checksIdle) {
      return
    }
    const connections = listConnections([state.backendPort, state.frontendPort])
    if (!connections) {
      checksIdle = false
      note('lsof is missing, so the idle timeout is off')
      return
    }
    if (
      [...connections].some((connection) => !seenConnections.has(connection))
    ) {
      lastActivityAt = Date.now()
    }
    seenConnections = connections
    if (Date.now() - lastActivityAt > idleMinutes * 60_000) {
      shutdown(`no requests or file changes for ${idleMinutes} minutes`)
    }
  }, CHECK_INTERVAL_MS)

  process.on('SIGTERM', () => shutdown('stop requested'))
  process.on('SIGINT', () => shutdown('interrupted'))

  child.on('exit', (code, signal) => {
    clearInterval(timer)
    for (const watcher of watchers) {
      watcher.close()
    }
    note(`server exited with ${signal ?? `code ${code}`}`)
    process.exit(0)
  })
}

const [command, arg] = process.argv.slice(2)
const commands = {
  start,
  status,
  stop,
  email,
  otp: () => otp(arg),
  supervise: () => supervise(arg),
}
if (!commands[command]) {
  fail(USAGE)
}
try {
  await commands[command]()
} catch (error) {
  fail(error.message)
}
