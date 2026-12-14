import './local.ts'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { realpathSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { turnSchemas } from './graph.ts'
import { git } from './project.ts'

import { RunnableLambda } from '@langchain/core/runnables'
import { z } from 'zod'

export const selection = z
  .object({
    harness: z.enum(['claude', 'codex', 'agy']),
    model: z.string().regex(/^[\w./:-]{0,120}$/),
    effort: z
      .enum(['', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent', 'minimal', 'none'])
      .default(''),
  })
  .strict()
export type Selection = z.output<typeof selection>
export function harnessEnv() {
  const env = { ...process.env }
  for (const key of Object.keys(env))
    if (
      /^(HC_|HERDR_|LANGHERDR_|LANGSMITH_|LANGCHAIN_|GIT_|ANTHROPIC_API_KEY|OPENAI_API_KEY|GEMINI_API_KEY|GOOGLE_API_KEY)/.test(
        key,
      )
    )
      delete env[key]
  return env
}

export function runnable(adapter: Adapter) {
  return RunnableLambda.from(async (req: Request) => req.schema.parse(await adapter(req)))
}
export const target = z.object({
  nativePanes: z.boolean().optional(),
  space: z.string().regex(/^sp[\w-]+$/),
  tab: z.string().regex(/^tb[\w-]+$/),
})
export type Target = z.infer<typeof target>
export type SessionSnapshot = { turn?: number; digest: string }
export type Session = {
  address: string
  dir: string
  run: string
  role: string
  model: string
  write?: boolean
  multi?: boolean
  turnId?: string
  snapshot?: SessionSnapshot
}
export interface Request {
  settings: Selection
  role: string
  cwd: string
  prompt: string
  stage: keyof typeof turnSchemas
  schema: z.ZodType
}
export type Adapter = (r: Request) => Promise<unknown>
function hc(...args: string[]) {
  try {
    return JSON.parse(
      execFileSync('hc', args, { encoding: 'utf8', stdio: 'pipe', timeout: 15000, env: harnessEnv() }),
    )
  } catch (e) {
    const err = e as { stderr?: string; code?: string }
    let detail = err.code === 'ENOENT' ? 'Install Herdr Core and check PATH.' : 'Check the terminal in Herdr.'
    try {
      detail = JSON.parse(err.stderr ?? '').error?.message || detail
    } catch {}
    throw Error('Herdr ' + args[0] + ' failed. ' + detail)
  }
}
function screenDigest(address: string) {
  try {
    const raw = execFileSync('hc', ['read', address, '--lines', '200'], {
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 5000,
      env: harnessEnv(),
    })
    const normalized = raw
      .split('\n')
      .map((line) => line.trimEnd())
      .join('\n')
      .trimEnd()
    return createHash('sha256').update(normalized).digest('hex')
  } catch {
    return ''
  }
}
const context =
  'Work inside the current repository. Discuss scope with the user. Only submit a result when LangHerdr explicitly requests it. No publishing, commits or subagents.'

// Protect the checkout and Git metadata even when a shell command starts child
// processes. Linked worktrees can keep their index and shared refs outside cwd.
function readOnlyShell(cwd: string, argv: string[]) {
  if (process.platform !== 'darwin') throw Error('Read-only shell access requires macOS')
  const [gitDir, commonDir] = git(cwd, [
    'rev-parse',
    '--path-format=absolute',
    '--git-dir',
    '--git-common-dir',
  ])
    .trimEnd()
    .split('\n')
  return [
    '/usr/bin/sandbox-exec',
    '-p',
    '(version 1)(allow default)(deny file-write* (subpath (param "ROOT")) (subpath (param "GITDIR")) (subpath (param "COMMON")))',
    '-D',
    'ROOT=' + realpathSync(cwd),
    '-D',
    'GITDIR=' + realpathSync(gitDir),
    '-D',
    'COMMON=' + realpathSync(commonDir),
    '/usr/bin/env',
    'GIT_OPTIONAL_LOCKS=0',
    ...argv,
  ]
}

export function command(
  settings: Selection,
  cwd: string,
  dir: string,
  write: boolean,
  web: boolean,
  prompt = '',
) {
  const { harness, model, effort } = selection.parse(settings)
  const instructions = write
    ? context
    : context +
      ' You may run tests and inspect Git in the shell. Keep the checkout and Git metadata read-only.'
  const args = model ? ['--model', model] : []
  const server = { command: process.execPath, args: [join(import.meta.dirname, 'report.ts'), dir] }
  if (harness === 'claude') {
    if (effort) args.push('--effort', effort)
    args.push(
      '--add-dir',
      dir,
      '--strict-mcp-config',
      '--mcp-config',
      JSON.stringify({ mcpServers: { langherdr: server } }),
      '--allowedTools',
      'mcp__langherdr__submit',
      '--append-system-prompt',
      instructions,
    )
    const tools = [
      'Read',
      'Grep',
      'Glob',
      ...(web ? ['WebSearch', 'WebFetch'] : []),
      'Bash',
      ...(write ? ['Edit', 'Write', 'NotebookEdit'] : []),
    ]
    const argv = [harness, ...args, '--tools', tools.join(','), '--', ...(prompt ? [prompt] : [])]
    return write ? argv : readOnlyShell(cwd, argv)
  }
  if (harness === 'codex') {
    const config = (key: string, value: unknown) => args.push('-c', key + '=' + JSON.stringify(value))
    if (effort) config('model_reasoning_effort', effort)
    config('mcp_servers.langherdr.command', server.command)
    config('mcp_servers.langherdr.args', server.args)
    config('developer_instructions', instructions)
    if (web) args.push('--search')
    return [
      harness,
      ...args,
      '--disable',
      'multi_agent',
      '--disable',
      'multi_agent_v2',
      '--sandbox',
      write ? 'workspace-write' : 'read-only',
      '--ask-for-approval',
      'on-request',
      ...(prompt ? [prompt] : []),
    ]
  }
  if (effort && /-(xhigh|high|medium|low)$/.test(model)) throw Error('Choose effort in the Gemini model ID')
  if (effort) args.push('--effort', effort)
  // agy does not accept per-session mcpServers. Give it a private mailbox,
  // and enforce a read-only checkout independently of its plan mode.
  const deny = [
    'invoke_subagent',
    'define_subagent',
    'manage_subagents',
    'swarm',
    'schedule',
    'run_workflow',
    'send_message',
    'mcp',
    ...(!web ? ['web_fetch', 'search_web'] : []),
  ]
  args.push(
    '--settings',
    JSON.stringify({ permissions: { deny: deny.map((t) => t + '(*)') } }),
    '--add-dir',
    dir,
  )

  if (prompt) args.push('-i', prompt)
  return write ? [harness, ...args] : readOnlyShell(cwd, [harness, ...args])
}

export function openSession(
  folder: string,
  run: string,
  dest: Target,
  model: string,
  req: Request,
  discuss = false,
  multi = false,
) {
  const { role, stage, cwd, settings } = req
  const dir = join(realpathSync(folder), 'sessions', randomUUID())
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(join(dir, 'stage'), stage)
  if (multi) writeFileSync(join(dir, 'multi'), '')
  let turnId: string | undefined
  if (!discuss) {
    writeFileSync(join(dir, 'requested'), '')
    if (multi) {
      turnId = randomUUID().slice(0, 12)
      writeFileSync(join(dir, 'turn.json'), JSON.stringify({ id: turnId, stage }))
    }
  }
  const resultFile = multi && turnId ? 'result-' + turnId + '.json' : 'result.json'
  const prompt = discuss ? '' : question(req, dir, resultFile)
  const write = stage === 'work'
  const argv = command(settings, cwd, dir, write, !role.startsWith('Worker '), prompt)
  const t = hc(
    'run',
    '--json',
    '--bg',
    '--no-parent',
    '--no-notify',
    '--cwd',
    cwd,
    '--label',
    (dest.nativePanes ? 'herdr.space=' : 'langherdr.space=') + dest.space,
    '--label',
    (dest.nativePanes ? 'herdr.tab=' : 'langherdr.tab=') + dest.tab,
    '--label',
    'langherdr.run=' + run,
    '--label',
    'langherdr.model=' + model,
    '--label',
    'langherdr.role=' + role,
    '--name',
    'lh-' + run.slice(0, 8) + '-' + role.toLowerCase().replace(' ', '-'),
    '--',
    ...argv,
  )
  if (!t.address || t.state !== 'live') throw Error(role + ' failed to start')
  return { address: t.address as string, run, dir, role, model, write, multi, turnId }
}
function question(req: Request, dir: string, resultFile = 'result.json') {
  const schemaJson = JSON.stringify(z.toJSONSchema(req.schema))
  const instruction =
    req.settings.harness === 'agy'
      ? 'As your final action use write_file to create ' +
        join(dir, resultFile) +
        ' with only a JSON object matching ' +
        schemaJson +
        '. This is the only permitted write outside the project.'
      : 'As your final action call the langherdr submit MCP tool with ONLY fields matching ' +
        schemaJson +
        '. Plain chat cannot advance the workflow.'
  // Keep task history out of terminal scrollback and command line length limits.
  const details = join(dir, 'assignment.txt')
  const long = Buffer.byteLength(req.prompt) > 1800
  if (long) writeFileSync(details, req.prompt, { mode: 0o600 })
  return [
    'LangHerdr request. Project root is ' +
      req.cwd +
      '. Use absolute paths there to read project files. Do not delegate.',
    long ? 'Read the complete ' + req.role + ' assignment in ' + details + ' and carry it out.' : req.prompt,
    instruction,
    'Stop after submitting.',
  ].join('\n')
}
function check(s: Session) {
  const t = hc('get', s.address, '--json')
  if (t.labels?.['langherdr.run'] !== s.run || t.labels?.['langherdr.role'] !== s.role)
    throw Error('Terminal ownership changed')
  return t
}
export function snapshotSession(s: Session): SessionSnapshot | undefined {
  try {
    const t = check(s)
    if (t.state !== 'live') return undefined
    return { turn: typeof t.turn === 'number' ? t.turn : undefined, digest: screenDigest(s.address) }
  } catch {
    return undefined
  }
}
export function sessionActivity(s: Session): { live: boolean; busy: boolean; changed: boolean } {
  let t: any
  try {
    t = check(s)
  } catch {
    return { live: false, busy: false, changed: false }
  }
  if (t.state !== 'live') return { live: false, busy: false, changed: false }
  const busy = Boolean(t.status && ['working', 'blocked'].includes(t.status.state))
  if (!s.snapshot) return { live: true, busy, changed: false }
  const turnChanged =
    typeof t.turn === 'number' && typeof s.snapshot.turn === 'number' && t.turn !== s.snapshot.turn
  const nextDigest = screenDigest(s.address)
  const digestChanged = Boolean(nextDigest && s.snapshot.digest && nextDigest !== s.snapshot.digest)
  return { live: true, busy, changed: turnChanged || digestChanged }
}
export function closeSession(s: Session) {
  if (check(s).state === 'live') hc('kill', s.address, '--json')
}
export function dispatch(s: Session, req: Request) {
  const t = check(s)
  if (t.state !== 'live') throw Error('Coordinator closed. Reopen it and discuss the scope.')
  if (t.status && !['done', 'idle'].includes(t.status.state))
    throw Error('Finish the Coordinator turn or permission prompt, then retry.')
  let resultFile = 'result.json'
  if (s.multi) {
    const turnId = randomUUID().slice(0, 12)
    s.turnId = turnId
    resultFile = 'result-' + turnId + '.json'
    writeFileSync(join(s.dir, 'stage'), req.stage)
    writeFileSync(join(s.dir, 'turn.json'), JSON.stringify({ id: turnId, stage: req.stage }))
  } else if (existsSync(join(s.dir, 'result.json'))) {
    throw Error('Expired report. Reopen the Coordinator.')
  }
  writeFileSync(join(s.dir, 'requested'), '')
  hc(
    'send',
    '--json',
    ...(t.status?.state === 'idle' ? ['--if', 'idle'] : []),
    s.address,
    question(req, s.dir, resultFile),
  )
}

export async function result(s: Session, cancelled: () => boolean) {
  const file = join(s.dir, s.multi && s.turnId ? 'result-' + s.turnId + '.json' : 'result.json')
  let submitted = 0
  while (!cancelled()) {
    await sleep(1000)
    const t = check(s)
    if (existsSync(file)) {
      const stat = lstatSync(file)
      if (!stat.isFile() || stat.size > 1024 * 1024) throw Error('Invalid result file')
      if (!submitted) submitted = Date.now()
      if (
        t.state === 'live' &&
        (['blocked', 'working'].includes(t.status?.state) || Date.now() - submitted < 1800)
      )
        continue
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      s.snapshot = snapshotSession(s)
      return parsed
    }
    if (t.state !== 'live')
      throw Error(s.role + ' closed before submitting a result. Check permissions or model and retry.')
  }
  throw Error('Cancelled')
}
