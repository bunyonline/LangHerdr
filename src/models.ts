import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { selection, harnessEnv, type Selection } from './harness.ts'
import { atomic } from './project.ts'

export type Provider = Selection['harness']
export type Model = { value: string; name: string; efforts: string[]; hidden: boolean }
export type Catalog = { models: Model[]; error?: string }
export type CatalogMap = Record<Provider, Catalog>
type Send = (message: object) => void
type Message = Record<string, any>

const EFFORT_RANK = ['persistent', 'ultra', 'max', 'xhigh', 'high', 'medium', 'low', 'minimal']
const AGY_SUFFIX = /^(.*)-(xhigh|high|medium|low)$/
const AGY_TIER_RANK = ['xhigh', 'high', 'medium', 'low']

function bestEffort(efforts: string[]) {
  for (const level of EFFORT_RANK) if (efforts.includes(level)) return level
  return efforts.at(-1) ?? ''
}

export function readCachedCatalog(dir: string): CatalogMap | undefined {
  const file = join(dir, 'catalog.json')
  if (!existsSync(file)) return undefined
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as CatalogMap
  } catch {
    return undefined
  }
}

export function writeCachedCatalog(dir: string, data: CatalogMap) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  atomic(join(dir, 'catalog.json'), JSON.stringify(data))
}

// Maximize reasoning effort for Mega-Cook Mode without mutating the saved role setting.
export function maxEffortModel(value: string, catalog?: Partial<CatalogMap>): string {
  const [harness, model = '', effort = ''] = value.split(':')
  const parsed = selection.parse({ harness, model, effort })
  const list = catalog?.[parsed.harness]?.models ?? []
  const key = parsed.model ? parsed.harness + ':' + parsed.model : parsed.harness
  if (parsed.harness === 'agy') {
    const match = AGY_SUFFIX.exec(parsed.model)
    if (match) {
      const base = match[1]
      const variants = list
        .map((m) => m.value.slice(4))
        .filter((id) => {
          const v = AGY_SUFFIX.exec(id)
          return v && v[1] === base
        })
      for (const tier of AGY_TIER_RANK) {
        if (variants.includes(base + '-' + tier)) return 'agy:' + base + '-' + tier
      }
      if (!list.length) return 'agy:' + base + '-xhigh'
      return 'agy:' + parsed.model
    }
    const entry = list.find((m) => m.value === key)
    if (entry) {
      const best = bestEffort(entry.efforts)
      return best ? (parsed.model ? `agy:${parsed.model}:${best}` : `agy::${best}`) : key
    }
    return value
  }
  const entry = list.find((m) => m.value === key || (!parsed.model && m.value === parsed.harness))
  if (entry) {
    const best = bestEffort(entry.efforts)
    if (!best) return value
    return `${parsed.harness}:${parsed.model}:${best}`
  }
  const fallback = parsed.harness === 'claude' ? (/opus/i.test(parsed.model) ? 'max' : 'high') : 'xhigh'
  const currentRank = EFFORT_RANK.indexOf(parsed.effort)
  const fallbackRank = EFFORT_RANK.indexOf(fallback)
  if (currentRank >= 0 && currentRank <= fallbackRank) return value
  return `${parsed.harness}:${parsed.model}:${fallback}`
}

function collect(provider: Provider, rows: Message[]) {
  const unique = new Map<string, Model>()
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const key = provider === 'claude' ? row.value : (row.model ?? row.id)
    if (typeof key !== 'string' || !key || !/^[\w./-]{1,120}$/.test(key)) continue
    const value = provider === 'claude' && key === 'default' ? provider : provider + ':' + key
    const options = provider === 'codex' ? row.supportedReasoningEfforts : row.supportedEffortLevels
    const efforts = new Set<string>()
    if (Array.isArray(options))
      for (const option of options) {
        const effort = typeof option === 'string' ? option : option?.reasoningEffort
        if (effort && selection.shape.effort.safeParse(effort).success) efforts.add(effort)
      }
    const name = typeof row.displayName === 'string' && row.displayName.trim() ? row.displayName.trim() : key
    unique.set(value, { value, name, efforts: [...efforts], hidden: row.hidden === true })
  }
  if (!unique.size) throw Error('No models returned')
  return [...unique.values()]
}

// Both JSON protocols expose their picker during initialization, before any conversation or model turn.
export function discovery(provider: Provider, send: Send) {
  const rows: Message[] = []
  const cursors = new Set<string>()
  let id = 1
  return {
    start() {
      if (provider === 'claude')
        send({ type: 'control_request', request_id: 'list', request: { subtype: 'initialize' } })
      if (provider === 'codex')
        send({
          id,
          method: 'initialize',
          params: { clientInfo: { name: 'langherdr', title: 'LangHerdr', version: '0.5.0' } },
        })
    },
    line(line: string): Model[] | undefined {
      if (provider === 'agy') {
        const [model, displayName] = line.split('\t')
        if (displayName) rows.push({ model, displayName })
        return
      }
      let e: Message
      try {
        e = JSON.parse(line)
      } catch {
        return
      }
      if (provider === 'claude') {
        if (e?.type !== 'control_response' || e.response?.request_id !== 'list') return
        const models = e.response?.response?.models
        if (!Array.isArray(models)) throw Error('Missing Claude model list')
        return collect(provider, models)
      }
      if (e?.id !== id || e.method) return
      if (e.error) throw Error('Codex model request failed')
      let cursor: string | undefined
      if (id === 1) send({ method: 'initialized' })
      else {
        if (!Array.isArray(e.result?.data)) throw Error('Missing Codex model list')
        rows.push(...e.result.data)
        cursor = e.result.nextCursor
        if (!cursor) return collect(provider, rows)
        if (cursors.has(cursor)) throw Error('Repeated cursor')
        cursors.add(cursor)
      }
      send({ id: ++id, method: 'model/list', params: { limit: 100, includeHidden: true, cursor } })
    },
    end() {
      return collect(provider, rows)
    },
  }
}

async function read(provider: Provider): Promise<Model[]> {
  const cwd = mkdtempSync(join(tmpdir(), 'langherdr-catalog-'))
  const args =
    provider === 'agy'
      ? ['models']
      : provider === 'codex'
        ? ['app-server', '--listen', 'stdio://']
        : [
            '-p',
            '--safe-mode',
            '--restricted',
            '--tools',
            '',
            '--strict-mcp-config',
            '--no-session-persistence',
            '--input-format',
            'stream-json',
            '--output-format',
            'stream-json',
            '--verbose',
          ]
  try {
    return await new Promise<Model[]>((resolve, reject) => {
      const child = spawn(provider, args, { cwd, stdio: ['pipe', 'pipe', 'ignore'], env: harnessEnv() })
      const reader = createInterface({ input: child.stdout })
      const protocol = discovery(provider, (msg) => child.stdin.write(JSON.stringify(msg) + '\n'))
      let models: Model[] | undefined
      let failed = false
      const timer = setTimeout(() => {
        failed = true
        child.kill('SIGKILL')
      }, 15000)
      child.stdin.on('error', () => {})
      child.once('error', reject)
      reader.on('line', (line) => {
        if (models || failed) return
        try {
          models = protocol.line(line)
          if (models) child.stdin.end()
        } catch {
          failed = true
          child.kill()
        }
      })
      child.once('close', (code) => {
        clearTimeout(timer)
        if (failed || code !== 0) return reject(Error('Catalog unavailable'))
        try {
          if (provider === 'agy') resolve(protocol.end())
          else if (models) resolve(models)
          else reject(Error('Incomplete catalog'))
        } catch (e) {
          reject(e)
        }
      })
      protocol.start()
      if (provider === 'agy') child.stdin.end()
    })
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

export async function catalogs(load = read): Promise<Record<Provider, Catalog>> {
  async function one(provider: Provider): Promise<Catalog> {
    try {
      return { models: await load(provider) }
    } catch (e) {
      return {
        models: [],
        error:
          (e as NodeJS.ErrnoException).code === 'ENOENT'
            ? 'CLI not found'
            : 'Could not load models. Check sign-in and retry.',
      }
    }
  }
  const [claude, codex, agy] = await Promise.all([one('claude'), one('codex'), one('agy')])
  return { claude, codex, agy }
}
