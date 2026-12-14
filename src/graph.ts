import './local.ts'
import { Annotation, Command, END, interrupt, MemorySaver, START, StateGraph } from '@langchain/langgraph'
import { deserialize, serialize } from 'node:v8'
import { z } from 'zod'
import { profiles } from '../mod/profiles.js'

export type Profile = keyof typeof profiles
export type Stage =
  | 'scope'
  | 'brainstorm'
  | 'plan'
  | 'approval'
  | 'work'
  | 'verify'
  | 'pair'
  | 'advisor'
  | 'test'
  | 'final'
  | 'complete'
const text = z.string().min(1)
const note = z.object({ summary: text }).strict()
const task = z
  .object({
    title: text,
    files: z.array(text).min(1),
    dependsOn: z.array(z.number().int().positive()),
    criteria: text,
  })
  .strict()
export const plan = note.extend({
  workers: z.number().int().min(1).max(100),
  tasks: z.array(task).min(1).max(200),
})
export const change = note.extend({})
export const harvest = z.object({ summary: z.string() }).strict()
export const review = note.extend({
  findings: z.array(
    z
      .object({
        severity: z.enum(['High', 'Medium', 'Low']),
        location: text,
        issue: text,
        resolution: text,
      })
      .strict(),
  ),
})
export const schemas = {
  scope: plan,
  brainstorm: note,
  plan,
  work: change,
  verify: review,
  pair: review,
  advisor: review,
}
export const turnSchemas = {
  ...schemas,
  harvest,
}
export const submitSchema = z
  .object({
    summary: z.string(),
    workers: z.number().int().min(1).max(100).optional(),
    tasks: z.array(task).min(1).max(200).optional(),
    findings: review.shape.findings.optional(),
  })
  .strict()
export type Task = z.infer<typeof task> & { done?: string; worker?: string; attempts?: number }
type Finding = z.infer<typeof review>['findings'][number]
export interface Flow {
  profile: Profile
  path: Stage[]
  stage: Stage
  waiting: boolean
  revision: string
  tasks: Task[]
  workers: number
  version: number
  brief: string
  feedback: string
  proposal: string
  findings: Finding[]
  tested?: string
  failures: Record<string, number>
  limit?: string
}
export type Step =
  | { kind: 'answer'; results: unknown[]; indices: number[]; revision: string }
  | { kind: 'send' | 'proceed' | 'approve' | 'changes' | 'extend'; text?: string }

export function fresh(profile: Profile, brief: string, revision: string): Flow {
  if (!Object.hasOwn(profiles, profile) || !brief.trim()) throw Error('Select a profile and enter a brief')
  return {
    profile,
    brief,
    revision,
    path: [...profiles[profile]] as Stage[],
    stage: 'scope',
    feedback: '',
    proposal: '',
    waiting: false,
    tasks: [],
    workers: 1,
    version: 0,
    findings: [],
    failures: {},
  }
}

// Dependencies use 1-based task numbers. Serialize tasks that touch the same file.
export function ready(f: Flow, cap = 4) {
  const used = new Set<string>(),
    indices: number[] = []
  for (const [i, t] of f.tasks.entries()) {
    if (indices.length >= Math.min(f.workers, cap, 100)) break
    if (t.done || t.dependsOn.some((n) => !f.tasks[n - 1]?.done) || t.files.some((p) => used.has(p))) continue
    indices.push(i)
    t.files.forEach((p) => used.add(p))
  }
  return indices
}

function next(f: Flow): Stage {
  if (f.profile === 'RC Only' && f.stage === 'verify') return 'advisor'
  const stage = f.path[f.path.indexOf(f.stage) + 1]
  if (!stage) throw Error('Invalid route')
  return stage
}

function repair(f: Flow, reason: string) {
  f.feedback = reason
  f.tested = undefined
  f.tasks = [
    {
      title: 'Resolve feedback',
      criteria: reason,
      dependsOn: [],
      files: [...new Set(f.tasks.flatMap((t) => t.files))],
    },
  ]
  f.stage = 'work'
}

export function transition(before: Flow, event: Step): Flow {
  const f = structuredClone(before)
  const stage = f.stage
  if (stage === 'complete') throw Error('Run already completed')
  if (f.limit) {
    if (event.kind !== 'extend') throw Error('Review limit reached')
    f.failures[f.limit] = 0
    delete f.limit
    return f
  }
  if (f.waiting) {
    f.waiting = false
    if (event.kind === 'send' && stage === 'scope' && event.text?.trim()) {
      f.feedback = event.text
      f.stage = 'scope'
    } else if (stage === 'scope' && event.kind === 'proceed') {
      f.stage = next(f)
    } else if (event.kind === 'changes' && event.text?.trim() && stage !== 'scope') {
      if (stage === 'approval') {
        f.stage = 'scope'
        f.feedback = event.text
      } else repair(f, event.text)
    } else if (event.kind === 'approve' && stage !== 'scope') {
      if (stage === 'test') f.tested = f.revision
      f.stage = next(f)
    } else throw Error('Action does not match the current decision')
  } else {
    if (event.kind !== 'answer' || !(stage in schemas)) throw Error('Waiting for agent results')
    if (
      event.results.length !== (stage === 'pair' ? 2 : stage === 'work' ? event.indices.length : 1) ||
      !event.results.length
    )
      throw Error('Incomplete batch')
    if (stage !== 'work' && event.revision !== f.revision) throw Error('Stale revision')
    if (stage === 'scope' || stage === 'plan') {
      const p = plan.parse(event.results[0])
      f.tasks = p.tasks.map((t, i) => {
        if (t.dependsOn.some((n) => n > i)) throw Error('Dependencies must be earlier task numbers')
        return t
      })
      f.workers = f.path.includes('approval') ? p.workers : 1
      f.proposal = p.summary
      f.feedback = ''
      f.version++
      if (stage === 'scope') f.waiting = true
      else f.stage = next(f)
    } else if (stage === 'brainstorm') {
      f.feedback = note.parse(event.results[0]).summary
      f.stage = next(f)
    } else if (stage === 'work') {
      const expected = ready(f, event.indices.length)
      if (expected.join() !== event.indices.join()) throw Error('Task was not eligible')
      event.indices.forEach((i, n) => {
        const t = f.tasks[i]
        t.done = change.parse(event.results[n]).summary
        t.worker = f.path.includes('approval') ? 'Worker ' + (n + 1) : 'Coordinator'
        t.attempts = (t.attempts ?? 0) + 1
      })
      f.revision = event.revision
      f.tested = undefined
      if (f.tasks.every((t) => t.done)) {
        f.stage = 'verify'
        f.feedback = ''
      }
    } else {
      if (stage === 'advisor' && f.path.includes('test') && f.tested !== f.revision)
        throw Error('Retesting required')
      f.findings = event.results.flatMap((r) => review.parse(r).findings)
      const blockers = f.findings.filter((x) => stage !== 'advisor' || x.severity !== 'Low')
      if (blockers.length) {
        f.failures[stage] = (f.failures[stage] ?? 0) + 1
        if (f.failures[stage] >= 3) f.limit = stage
        repair(f, JSON.stringify(blockers))
      } else f.stage = next(f)
    }
  }
  if (['approval', 'test', 'final'].includes(f.stage)) f.waiting = true
  return f
}

// Graph nodes contain no I/O. A resume replays only a pure transition, never an edit or a CLI call.
const state = Annotation.Root({ flow: Annotation<Flow>() })
export async function advance(input: Flow, checkpoint?: Uint8Array, event?: Step) {
  const memory = new MemorySaver()
  if (checkpoint) Object.assign(memory, deserialize(checkpoint))
  const stages = [...new Set([...input.path, 'work', 'verify'])].filter((s) => s !== 'complete')
  const route = ({ flow }: { flow: Flow }) => (flow.stage === 'complete' ? END : flow.stage)
  const graph: StateGraph<typeof state.spec, typeof state.State, typeof state.Update, string> =
    new StateGraph(state)
  for (const stage of stages) {
    graph.addNode(stage, ({ flow }) => {
      if (flow.stage !== stage) throw Error('Wrong stage')
      const action = interrupt({
        stage,
        revision: flow.revision,
        waiting: flow.waiting,
        limit: flow.limit,
      }) as Step
      return { flow: transition(flow, action) }
    })
  }
  for (const name of [START, ...stages]) graph.addConditionalEdges(name, route, [...stages, END])
  const app = graph.compile({ checkpointer: memory })
  const config = { configurable: { thread_id: 'cycle' } }
  await app.invoke(event ? new Command({ resume: event }) : { flow: input }, config)
  const result = (await app.getState(config)).values.flow as Flow
  // Retain only the latest full checkpoint and its interrupt. The audit log holds prior decisions.
  const entries = memory.storage.cycle['']
  const latest = Object.keys(entries).sort().at(-1)!
  memory.storage.cycle[''] = { [latest]: entries[latest] }
  for (const key of Object.keys(memory.writes)) if (!key.includes(latest)) delete memory.writes[key]
  return { flow: result, checkpoint: serialize({ storage: memory.storage, writes: memory.writes }) }
}
