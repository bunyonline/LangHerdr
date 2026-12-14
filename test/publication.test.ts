import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { git } from '../src/project.ts'
import { Store, drain, canRun } from '../src/runner.ts'
import type { Host, Publication, Pull, StopAfter } from '../src/publisher.ts'

const folder = mkdtempSync(join(tmpdir(), 'lh-publish-'))
process.env.LANGHERDR_HOME = join(folder, 'state')
after(() => rmSync(folder, { recursive: true, force: true }))

class Remote implements Host {
  base: string
  pr?: Pull
  pushes = 0
  creates = 0
  merges = 0
  loseCreate = false
  loseMerge = false
  constructor(base: string) {
    this.base = base
  }
  target() {
    return { repo: 'demo/example', branch: 'main', base: this.base }
  }
  find() {
    return this.pr?.number
  }
  push() {
    this.pushes++
  }
  create(p: Publication) {
    this.creates++
    this.pr = {
      number: 12,
      state: 'OPEN',
      headRefName: p.head,
      headRefOid: p.sha,
      baseRefName: p.branch,
      baseRefOid: p.base,
      isCrossRepository: false,
      mergeStateStatus: 'CLEAN',
      mergeable: 'MERGEABLE',
      isDraft: false,
      reviewDecision: null,
      statusCheckRollup: [],
    }
    if (this.loseCreate) throw Error('Interrupted after PR creation')
    return this.pr.number
  }
  read() {
    return this.pr!
  }
  merge(p: Publication) {
    assert.equal(p.sha, this.pr!.headRefOid)
    this.merges++
    this.pr!.state = 'MERGED'
    this.pr!.mergeCommit = { oid: 'a'.repeat(40) }
    this.base = this.pr!.mergeCommit.oid
    if (this.loseMerge) throw Error('Lost merge response')
  }
}
async function fixture(stopAfter: StopAfter = 'merge') {
  const root = mkdtempSync(join(folder, 'repo-'))
  git(root, ['init', '-q', '-b', 'main'])
  git(root, ['config', 'user.name', 'Test'])
  git(root, ['config', 'user.email', 'test@example.invalid'])
  writeFileSync(join(root, 'original'), 'base')
  git(root, ['add', '.'])
  git(root, ['commit', '-qm', 'fixture'])
  writeFileSync(join(root, 'original'), 'staged')
  git(root, ['add', 'original'])
  writeFileSync(join(root, 'original'), 'working')
  const host = new Remote(git(root, ['rev-parse', 'HEAD']).trim())
  const store = new Store(root, host)
  const id = await store.start({ profile: 'SAW Only', brief: 'synthetic' })
  const read = () => store.read()!
  const act = (kind: string, text = '') => store.action(id, read().seq, kind, text)
  await act('auto', 'on')
  await assert.rejects(act('preview'), /not ready/)
  await drain(store, async (req) => {
    if (req.stage === 'scope')
      return {
        summary: 'plan',
        workers: 1,
        tasks: [{ title: 'demo', criteria: 'test', files: ['demo'], dependsOn: [] }],
      }
    if (req.stage === 'work') {
      writeFileSync(join(root, 'demo'), 'done')
      return { summary: 'ok' }
    }
    return { summary: 'verified', findings: [] }
  })
  if (stopAfter === 'commit') host.target = () => assert.fail('Local commits must work offline')
  await act('preview', stopAfter)
  const p = read().publication!
  let now = Date.now()
  const tick = () => new Store(root, host).publish(id, p.sha, (now += 16000))
  return { host, store, read, root, p, act, tick, id }
}

test('preview is private, exact and bound to manual approval, independent of the user index', async () => {
  const { root, read, p, act, tick, host, id, store } = await fixture()
  assert.equal(p.phase, 'preview')
  assert.equal(git(root, ['diff', '--check', p.base, p.sha]), '')
  assert.equal(await tick(), false)
  assert.equal(canRun(read()), false)
  assert.equal(host.pushes, 0)
  assert.equal(git(root, ['show', p.sha + ':original']), 'working')
  assert.equal(git(root, ['show', ':original']), 'staged')
  assert.equal(git(root, ['rev-parse', 'HEAD']).trim(), host.base)
  assert.ok(p.files.includes('demo'))
  assert.ok(p.files.some((name) => name.includes('/reviews/')))
  const record = 'AGENT_WORKFLOW/runs/' + id + '/events.jsonl'
  const frozen = git(root, ['show', p.sha + ':' + record])
  await assert.rejects(act('publish', 'wrong'), /decision/)
  const seq = read().seq
  await act('publish', p.sha)
  await assert.rejects(store.action(id, seq, 'publish', p.sha), /Stale/)
  await assert.rejects(store.start({ profile: 'SAW Only', brief: 'x' }), /locked/)
  await assert.rejects(act('approve'), /pending/)
  for (let i = 0; i < 7; i++) await tick()
  assert.equal(read().flow.stage, 'complete')
  assert.equal(read().active, false)
  assert.deepEqual([host.pushes, host.creates, host.merges], [1, 1, 1])
  assert.equal(readFileSync(join(root, record), 'utf8'), frozen)
  const path = join(root, '.git/langherdr/receipts', id, p.sha + '.json')
  assert.ok(existsSync(path))
  const recordData = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(recordData.publication.merged, 'a'.repeat(40))
  assert.ok(recordData.events.find((e: any) => e.type === 'publish'))
})

test('restart after PR creation, confirm existing PR, reconcile lost merge without another mutation', async () => {
  const { host, read, p, act, tick } = await fixture()
  host.loseCreate = host.loseMerge = true
  await act('publish', p.sha)
  await tick() // local commit
  await tick()
  await tick()
  assert.match(read().publication!.error!, /Interrupted/)
  await act('refresh')
  await tick()
  assert.equal(read().publication!.phase, 'confirm')
  await assert.rejects(act('confirm-pr', '13'))
  await act('confirm-pr', '12')
  await tick()
  await tick()
  await tick()
  assert.match(read().publication!.error!, /Lost merge/)
  await act('refresh')
  await tick()
  assert.equal(read().publication!.phase, 'merged')
  assert.deepEqual([host.creates, host.merges], [1, 1])
})

test('required review, pending checks, failures and changed PR head all prevent merge', async () => {
  const { host, p, act, tick, read } = await fixture()
  await act('publish', p.sha)
  await tick() // local commit
  await tick()
  await tick()
  const pr = host.pr!
  pr.reviewDecision = 'REVIEW_REQUIRED'
  await tick()
  assert.match(read().publication!.notice!, /review/)
  pr.reviewDecision = null
  pr.statusCheckRollup = [{ status: 'IN_PROGRESS' }]
  await tick()
  assert.match(read().publication!.notice!, /checks/)
  pr.statusCheckRollup = [{ status: 'COMPLETED', conclusion: 'FAILURE', name: 'CI' }]
  await tick()
  assert.match(read().publication!.error!, /failed: CI/)
  pr.statusCheckRollup = [{ status: 'COMPLETED', conclusion: 'SUCCESS' }]
  await act('refresh')
  await tick()
  await tick()
  assert.equal(read().publication!.phase, 'merge')
  pr.headRefOid = 'f'.repeat(40)
  await tick()
  assert.equal(read().publication!.phase, 'stale')
  assert.equal(host.merges, 0)
  await assert.rejects(act('refresh'))
  await act('recheck')
  assert.equal(read().flow.stage, 'verify')
  assert.equal(read().publication, undefined)
  assert.equal(await tick(), false)
})

test('stale local changes and changed target block publication, cancellation prevents dispatch', async () => {
  const { host, p, act, tick, read, root } = await fixture()
  writeFileSync(join(root, 'demo'), 'different')
  await assert.rejects(act('publish', p.sha), /changed/)
  writeFileSync(join(root, 'demo'), 'done')
  await act('publish', p.sha)
  await tick() // local commit
  host.base = 'a'.repeat(40)
  await tick()
  assert.equal(read().publication!.phase, 'stale')
  assert.equal(host.pushes, 0)
  await act('cancel')
  assert.equal(await tick(), false)
})

test('a failed receipt export locks the run until repaired without repeating the merge', async () => {
  const { act, root, host, tick, read, p, id } = await fixture()
  await act('publish', p.sha)
  for (let i = 0; i < 6; i++) await tick()
  assert.equal(host.merges, 1)
  const file = join(root, '.git/langherdr/receipts', id, p.sha + '.json')
  rmSync(file)
  mkdirSync(file)
  await tick()
  assert.equal(read().active, true)
  assert.match(read().exportError!, /receipt/)
  rmSync(file, { recursive: true })
  await act('retry')
  assert.equal(read().active, false)
  assert.equal(host.merges, 1)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).publication.phase, 'merged')
})

test('only the current run history is included and editing it blocks approval', async () => {
  const { act, root, host, p, id, read } = await fixture()
  writeFileSync(join(root, 'AGENT_WORKFLOW/runs', id, 'summary.md'), 'edited review')
  await assert.rejects(act('publish', p.sha), /record changed/)
  assert.equal(host.pushes, 0)
  await act('discard')
  writeFileSync(join(root, 'AGENT_WORKFLOW', 'notes.md'), 'private notes')
  await act('preview', 'commit')
  assert.ok(!read().publication!.files.includes('AGENT_WORKFLOW/notes.md'))
  assert.equal(host.creates, 0)
})

for (const [stopAfter, phase, pushes, creates] of [
  ['commit', 'committed', 0, 0],
  ['push', 'pushed', 1, 0],
  ['pr', 'opened', 1, 1],
] as const) {
  test('publishing through ' + stopAfter + ' ends the cycle without later actions', async () => {
    const { root, p, act, tick, host, read, store, id } = await fixture(stopAfter)
    assert.equal(p.stopAfter, stopAfter)
    const ref = 'refs/heads/' + p.head
    assert.equal(git(root, ['for-each-ref', ref]), '')
    if (stopAfter !== 'pr') host.find = () => assert.fail('Unapproved PR lookup')
    await act('publish', p.sha)
    for (let n = 0; n < 6; n++) await tick()
    assert.equal(git(root, ['rev-parse', ref]).trim(), p.sha)
    assert.equal(git(root, ['rev-parse', 'HEAD']).trim(), host.base)
    assert.equal(git(root, ['show', ':original']), 'staged')
    assert.equal(read().publication!.phase, phase)
    assert.equal(read().active, false)
    assert.equal(read().flow.stage, 'complete')
    assert.deepEqual([host.pushes, host.creates, host.merges], [pushes, creates, 0])
    const data = JSON.parse(readFileSync(join(root, '.git/langherdr/receipts', id, p.sha + '.json'), 'utf8'))
    assert.equal(data.publication.stopAfter, stopAfter)
    assert.equal(data.publication.phase, phase)
    await assert.rejects(act('refresh'))
    await store.start({ profile: 'SAW Only', brief: 'next' })
    assert.equal(read().publication, undefined)
  })
}

test('lost PR response can only finish the approved PR-only run', async () => {
  const { host, read, p, act, tick } = await fixture('pr')
  host.loseCreate = true
  await act('publish', p.sha)
  for (let i = 0; i < 3; i++) await tick()
  await act('refresh')
  await tick()
  assert.equal(read().publication!.phase, 'confirm')
  await act('confirm-pr', '12')
  await tick()
  assert.equal(read().publication!.phase, 'opened')
  assert.equal(read().active, false)
  assert.equal(host.merges, 0)
  assert.equal(host.creates, 1)
})

test('publication allows .env files for owner review while still excluding key files', async () => {
  const { root, store, read, act } = await fixture('commit')
  await act('discard')
  writeFileSync(join(root, '.env.example'), 'PORT=3000\n')
  writeFileSync(join(root, '.env'), 'LOCAL=1\n')
  await act('recheck')
  await drain(store, async () => ({ summary: 'verified', findings: [] }))
  await act('preview', 'commit')
  assert.ok(read().publication!.files.includes('.env.example'))
  assert.ok(read().publication!.files.includes('.env'))
  await act('discard')
  writeFileSync(join(root, 'private.key'), 'secret\n')
  await act('recheck')
  await drain(store, async () => ({ summary: 'verified', findings: [] }))
  await assert.rejects(act('preview', 'commit'), /Inspect excluded publication path: private\.key/)
})
