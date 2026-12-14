import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
  symlinkSync,
  readdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store, drain } from '../src/runner.ts'
import { git, integrate, revision, safe, prepareTree } from '../src/project.ts'
import { command, type Adapter } from '../src/harness.ts'
import { change, plan, review } from '../src/graph.ts'

const workspace = mkdtempSync(join(tmpdir(), 'langherdr-tests-'))
process.env.LANGHERDR_HOME = join(workspace, 'state')
test.after(() => rmSync(workspace, { recursive: true, force: true }))
function repo() {
  const root = mkdtempSync(join(workspace, 'project-'))
  git(root, ['init', '-q'])
  writeFileSync(join(root, 'example.txt'), 'baseline\n')
  git(root, ['add', 'example.txt'])
  git(root, ['-c', 'user.email=test@example.org', '-c', 'user.name=test', 'commit', '-qm', 'fixture'])
  return new Store(root)
}
const task = (n: number) => ({ title: 'Task ' + n, files: ['file' + n], criteria: 'written', dependsOn: [] })
const scripted: Adapter = async (req) => {
  const input = JSON.parse(req.prompt.split('\n').at(-1)!)
  if (req.schema === plan)
    return { summary: 'plan', workers: 4, tasks: Array.from({ length: 5 }, (_, i) => task(i + 1)) }
  if (req.schema === change) {
    const path = input.assigned.files[0]
    assert.ok(!('source' in input))
    writeFileSync(join(req.cwd, path), 'added\n')
    return { summary: path }
  }
  return req.schema === review ? { summary: 'ok', findings: [] } : { summary: 'feedback' }
}
async function action(s: Store, kind: string, text = '', role = '') {
  const { id, seq } = s.read()!
  await s.action(id, seq, kind, text, role)
}
test('multi-agent handoff, locked profile, capped fan-out, gate replay and reset', async () => {
  const s = repo()
  const opts = { profile: 'Full MAWF+RC', brief: 'build' } as const
  await s.start(opts)
  await assert.rejects(s.start(opts), /locked/)
  await drain(s, scripted)
  await action(s, 'proceed')
  await drain(new Store(s.root), scripted)
  await action(s, 'cap', '2')
  await action(s, 'model', 'claude:sonnet', 'Worker 1')
  const r = s.read()!
  assert.equal(r.flow.stage, 'approval')
  await action(s, 'approve')
  await assert.rejects(s.action(r.id, r.seq, 'approve'), /Stale/)
  let active = 0,
    peak = 0
  const models: string[] = []
  await drain(new Store(s.root), async (req) => {
    if (req.schema === change) {
      active++
      peak = Math.max(active, peak)
      models.push(req.settings.model)
      await new Promise((res) => setTimeout(res, 12))
      active--
    }
    return scripted(req)
  })
  assert.equal(peak, 2)
  assert.deepEqual(models, ['sonnet', '', 'sonnet', '', 'sonnet'])
  const v = s.read()!
  assert.equal(v.flow.stage, 'final', v.error)
  assert.equal(v.flow.tasks.filter((t) => t.done).length, 5)
  assert.equal(git(s.root, ['worktree', 'list', '--porcelain']).match(/^worktree /gm)?.length, 1)
  await action(s, 'approve')
  assert.equal(s.read()!.active, false)
  assert.ok(existsSync(join(s.root, 'AGENT_WORKFLOW/runs', r.id, 'plans')))
  assert.ok(
    readFileSync(join(s.root, 'AGENT_WORKFLOW/runs', r.id, 'events.jsonl'), 'utf8').includes(
      'local-approval',
    ),
  )
  await s.start({ ...opts, profile: 'SAW Only' })
  assert.equal(s.read()!.settings['Worker 1'], undefined)
  assert.equal(s.read()!.cap, 4)
})
test('live settings changes do not interrupt a turn. Pause drains, cancel blocks further calls', async () => {
  const s = repo()
  await s.start({ profile: 'SAW Only', brief: 'test' })
  await drain(s, async (req) => {
    await action(s, 'model', 'codex', 'Coordinator')
    await action(s, 'pause')
    assert.equal(req.settings.harness, 'claude')
    return scripted(req)
  })
  assert.equal(s.read()!.paused, true)
  await action(s, 'resume')
  await action(s, 'proceed')
  await drain(s, async (req) => {
    assert.equal(req.settings.harness, 'codex')
    await action(s, 'cancel')
    return scripted(req)
  })
  assert.equal(s.read()!.active, false)
  // Cancellation leaves direct edits in the checkout. No verify turn may run.
  assert.equal(readFileSync(join(s.root, 'file1'), 'utf8'), 'added\n')
  assert.equal(s.read()!.flow.stage, 'work')
})
test('stale changes and invalid model output fail closed', async () => {
  const s = repo()
  await s.start({ profile: 'RC Only', brief: 'review' })
  await drain(s, scripted)
  await action(s, 'proceed')
  await drain(s, async () => ({ summary: 'missing findings' }))
  assert.ok(s.read()!.error)
  await action(s, 'retry')
  await drain(s, scripted)
  writeFileSync(join(s.root, 'example.txt'), 'modified')
  await assert.rejects(action(s, 'approve'), /Revision changed/)
})
test('path boundaries, overlapping edits, stale base and cleanup on failure', () => {
  const s = repo(),
    r = s.root
  symlinkSync(workspace, join(r, 'link'))
  for (const p of ['../data', '.git/config', 'secret.key', 'link/data', 'AGENT_WORKFLOW/file', '/tmp/x'])
    assert.throws(() => safe(r, p))
  assert.equal(safe(r, '.env'), join(r, '.env'))
  assert.equal(safe(r, '.env.example'), join(r, '.env.example'))
  writeFileSync(join(r, '.env'), 'sensitive')
  const before = revision(r)
  const trees = [prepareTree(r, s.folder), prepareTree(r, s.folder)]
  for (const tree of trees) writeFileSync(join(tree.dir, 'file1'), 'added')
  assert.throws(() => integrate(r, before, trees), /conflict/)
  assert.ok(!existsSync(join(r, 'file1')))
  writeFileSync(join(r, 'other'), 'new')
  assert.throws(() => integrate(r, before, [trees[0]]), /changed/)
  for (const tree of trees) git(r, ['worktree', 'remove', '--force', tree.dir])
})

test('native CLI permissions follow role, no print or exec mode', () => {
  const { root } = repo()
  const cmd = (harness: 'claude' | 'codex' | 'agy', write = false, web = true) =>
    command({ harness, model: '', effort: '' }, root, workspace, write, web)
  assert.ok(cmd('claude', true).some((s) => s.includes('Bash,Edit')))
  assert.equal(cmd('claude', true)[0], 'claude')
  assert.equal(cmd('agy', true)[0], 'agy')
  assert.ok(cmd('codex').includes('--search'))
  assert.ok(cmd('codex').includes('read-only'))
  assert.ok(cmd('codex', true, false).includes('workspace-write'))
  assert.ok(!cmd('codex', true, false).includes('--search'))
  assert.ok(!cmd('codex').includes('exec'))
  if (process.platform === 'darwin') {
    const claude = cmd('claude')
    assert.equal(claude[claude.indexOf('--tools') + 1], 'Read,Grep,Glob,WebSearch,WebFetch,Bash')
    assert.ok(!claude.slice(claude.indexOf('claude')).includes('-p'))
    const agy = cmd('agy')
    const { deny } = JSON.parse(agy[agy.indexOf('--settings') + 1]).permissions
    assert.ok(!deny.includes('command(*)'))
    assert.ok(deny.includes('invoke_subagent(*)'))
    assert.ok(!deny.includes('search_web(*)'))
    assert.ok(!agy.includes('--print'))
    for (const args of [claude, agy]) {
      assert.equal(args[0], '/usr/bin/sandbox-exec')
      assert.ok(args.includes('ROOT=' + root))
      assert.ok(args.includes('GIT_OPTIONAL_LOCKS=0'))
    }
  }
  assert.throws(() =>
    command(
      { harness: 'agy', model: 'gemini-4-neon-high', effort: 'low' },
      workspace,
      workspace,
      false,
      true,
    ),
  )
})

test(
  'review shells run tests and Git reads but cannot change linked worktrees or refs',
  {
    skip: process.platform !== 'darwin',
  },
  (t) => {
    const s = repo()
    const { dir } = prepareTree(s.root, s.folder)
    writeFileSync(join(dir, 'example.test.mjs'), "import test from 'node:test'; test('fixture', () => {})")
    writeFileSync(join(dir, 'example.txt'), 'pending change\n')
    // The inner node --test must run as a standalone CLI, not a test runner child.
    const { NODE_TEST_CONTEXT, ...env } = process.env
    for (const harness of ['claude', 'agy'] as const) {
      const argv = command({ harness, model: '', effort: '' }, dir, s.folder, false, true)
      const run = (...args: string[]) =>
        spawnSync(argv[0], [...argv.slice(1, argv.indexOf(harness)), ...args], {
          cwd: dir,
          encoding: 'utf8',
          env,
        })
      const tests = run(process.execPath, '--test', 'example.test.mjs')
      if (tests.stderr.includes('sandbox_apply: Operation not permitted'))
        return t.skip('macOS prohibits applying this sandbox inside another sandbox')
      assert.equal(tests.status, 0, tests.stderr)
      assert.match(tests.stdout, /fixture/)
      assert.match(run('git', 'status', '--short').stdout, / M example.txt/)
      assert.match(run('git', 'diff').stdout, /pending change/)
      assert.equal(run('git', 'rev-parse', 'HEAD').stdout, git(dir, ['rev-parse', 'HEAD']))
      assert.notEqual(run('/usr/bin/touch', 'forbidden').status, 0)
      assert.notEqual(run('git', 'add', 'example.txt').status, 0)
      assert.notEqual(run('git', 'update-ref', 'refs/heads/forbidden', 'HEAD').status, 0)
      assert.ok(!existsSync(join(dir, 'forbidden')))
      assert.equal(git(dir, ['branch', '--list', 'forbidden']), '')
    }
  },
)

test('a failed audit export holds dispatch and retries export before acting', async () => {
  const s = repo()
  const file = join(s.root, 'AGENT_WORKFLOW')
  writeFileSync(file, 'existing file')
  await s.start({ profile: 'SAW Only', brief: 'test' })
  assert.ok(s.read()!.exportError)
  await drain(s, async () => {
    assert.fail('unexpected call')
  })
  assert.equal(readFileSync(file, 'utf8'), 'existing file')
  rmSync(file)
  await action(s, 'retry')
  await drain(s, scripted)
  assert.ok(s.read()!.flow.waiting)
})
test('approval changes and edits preserve unstaged changes and leave the index alone', async () => {
  const s = repo()
  const file = join(s.root, 'example.txt')
  writeFileSync(file, 'baseline\nlocal modification\n')
  const rev = revision(s.root)
  const tree = prepareTree(s.root, s.folder)
  writeFileSync(
    join(tree.dir, 'example.txt'),
    readFileSync(join(tree.dir, 'example.txt'), 'utf8').replace('baseline', 'updated'),
  )
  integrate(s.root, rev, [tree])
  assert.equal(readFileSync(file, 'utf8'), 'updated\nlocal modification\n')
  assert.equal(git(s.root, ['diff', '--cached']), '')
  git(s.root, ['worktree', 'remove', '--force', tree.dir])
})

test('invalid or unavailable harness does not trigger a fallback', async () => {
  const s = repo()
  await s.start({ profile: 'SAW Only', brief: 'hello' })
  await assert.rejects(action(s, 'model', 'invalid:foo', 'Coordinator'))
  await action(s, 'model', 'codex:unavailable', 'Coordinator')
  let count = 0
  await drain(s, async () => {
    count++
    throw Error('Model unavailable')
  })
  assert.equal(count, 1)
  assert.match(s.read()!.error!, /unavailable/)
  assert.equal(s.read()!.flow.stage, 'scope')
})
test('a question at an approval stays at that gate and cannot approve anything', async () => {
  const s = repo()
  await s.start({ profile: 'Reduced MAWF Only', brief: 'hello' })
  await drain(s, scripted)
  await action(s, 'proceed')
  const before = s.read()!.flow
  await action(s, 'send', 'Can you explain this plan?')
  await drain(s, async (req) => {
    assert.match(req.prompt, /explain this plan/)
    return { summary: 'This is the plan.' }
  })
  assert.deepEqual(s.read()!.flow, before)
  assert.equal(s.read()!.flow.stage, 'approval')
  assert.equal(s.read()!.queued.length, 0)
  assert.ok(!existsSync(join(s.root, 'file1')))
})

test('a Worker reads the whole checkout and edits a dependency outside the predicted files', async () => {
  const s = repo()
  const large = 'x'.repeat(100000)
  writeFileSync(join(s.root, 'dependency'), large)
  await s.start({ profile: 'Reduced MAWF Only', brief: 'note' })
  await drain(s, async () => ({ summary: 'one task', workers: 1, tasks: [task(1)] }))
  await action(s, 'proceed')
  await action(s, 'approve')
  await drain(s, async (req) => {
    assert.ok(!req.prompt.includes(large))
    if (req.stage === 'work') {
      assert.notEqual(req.cwd, s.root)
      assert.equal(readFileSync(join(req.cwd, 'dependency'), 'utf8'), large)
      writeFileSync(join(req.cwd, 'dependency'), large + '!')
      return { summary: 'changed dependency' }
    }
    assert.equal(req.cwd, s.root)
    return { summary: 'verified', findings: [] }
  })
  assert.equal(s.read()!.flow.stage, 'final', s.read()!.error)
  assert.equal(readFileSync(join(s.root, 'dependency'), 'utf8'), large + '!')
  assert.equal(git(s.root, ['diff', '--cached']), '')
})

test('Auto-Approve advances scope, plan, tests and retest, leaving final publication manual', async () => {
  const s = repo()
  await s.start({ profile: 'Reduced MAWF+RC', brief: 'build' })
  await drain(s, scripted)
  assert.equal(s.read()!.flow.stage, 'scope')
  assert.equal(s.read()!.autoApprove, false)
  await action(s, 'auto', 'on')
  let reviews = 0
  await drain(new Store(s.root), async (req) => {
    if (req.stage === 'scope') assert.fail('should not redispatch scope')
    if (req.stage === 'advisor' && ++reviews === 1)
      return {
        summary: 'fix',
        findings: [{ severity: 'Medium', location: 'file1', issue: 'wrong', resolution: 'change' }],
      }
    return scripted(req)
  })
  const v = s.read()!
  assert.equal(v.flow.stage, 'final', v.error)
  assert.equal(v.active, true)
  assert.equal(reviews, 2)
  assert.deepEqual(
    v.history.filter((x) => x.automatic).map((x) => x.gate),
    ['scope', 'approval', 'test', 'test'],
  )
  assert.ok(!v.history.some((x) => x.type === 'local-approval'))
  await action(s, 'approve')
  await s.start({ profile: 'SAW Only', brief: 'next' })
  assert.equal(s.read()!.autoApprove, false)
  await action(s, 'auto', 'on')
  await drain(s, scripted)
  assert.equal(s.read()!.flow.stage, 'test')
  assert.equal(s.read()!.active, true)
})
test('Auto-Approve respects a mid-turn opt-out, pause and a changed checkout', async () => {
  const s = repo()
  await s.start({ profile: 'SAW+RC', brief: 'build' })
  await action(s, 'auto', 'on')
  await drain(s, async (req) => {
    await action(s, 'auto', 'off')
    return scripted(req)
  })
  assert.equal(s.read()!.flow.stage, 'scope')
  await action(s, 'pause')
  await action(s, 'auto', 'on')
  await drain(s, scripted)
  assert.equal(s.read()!.flow.stage, 'scope')
  writeFileSync(join(s.root, 'other'), 'outside edit')
  await action(s, 'resume')
  await drain(s, scripted)
  assert.match(s.read()!.error!, /Revision changed/)
  assert.equal(s.read()!.autoApprove, false)
  assert.equal(s.read()!.flow.stage, 'scope')
})
test('Auto-Approve never extends exhausted review rounds', async () => {
  const s = repo()
  await s.start({ profile: 'RC Only', brief: 'review' })
  await action(s, 'auto', 'on')
  await drain(s, async (req) =>
    req.stage === 'advisor'
      ? {
          summary: 'needs work',
          findings: [{ severity: 'High', location: 'file1', issue: 'wrong', resolution: 'change' }],
        }
      : scripted(req),
  )
  assert.equal(s.read()!.flow.limit, 'advisor', s.read()!.error)
  assert.equal(s.read()!.flow.failures.advisor, 3)
  assert.equal(s.read()!.active, true)
})

test('Coordinator terminal harvest records owner decisions before Workers and Buddy to break Joint Review loops', async () => {
  const s = repo()
  await s.start({ profile: 'Full MAWF Only', brief: 'build fallback' })
  await drain(s, scripted)
  await action(s, 'proceed')
  await drain(s, scripted)
  await action(s, 'approve')
  let pairRounds = 0
  let harvested = false
  let workerSawDecision = false
  let buddySawDecision = false
  const adapter: Adapter = async (req) => {
    const input = JSON.parse(req.prompt.split('\n').at(-1)!)
    if (req.stage === 'work') {
      if ((input.ownerDecisions ?? []).some((d: string) => d.includes('Option A'))) workerSawDecision = true
      return scripted(req)
    }
    if (req.stage === 'pair') {
      const answered = (input.ownerDecisions ?? []).some((d: string) => d.includes('Option A'))
      if (req.role === 'Buddy' && answered) buddySawDecision = true
      if (!answered) {
        pairRounds++
        return {
          summary: 'Need owner decision',
          findings: [
            {
              severity: 'High',
              location: 'file1',
              issue: 'Blocking question: Option A or Option B?',
              resolution: 'Ask owner',
            },
          ],
        }
      }
      return { summary: 'Resolved with Option A', findings: [] }
    }
    return scripted(req)
  }
  await drain(s, adapter, {
    harvestCoordinator: async (run) => {
      if (run.flow.stage === 'work' && pairRounds > 0 && !harvested) {
        harvested = true
        return 'User chose Option A in Coordinator terminal.'
      }
      return undefined
    },
  })
  const v = s.read()!
  assert.equal(v.flow.stage, 'final', v.error)
  assert.equal(workerSawDecision, true)
  assert.equal(buddySawDecision, true)
  assert.ok(v.decisions.some((d) => d.includes('Owner (via Coordinator terminal)')))
})

test('Labs Mega-Swarm and Mega-Cook apply profile-agnostically, preserve base settings and reset on new run', async () => {
  const s = repo()
  await s.start({ profile: 'Reduced MAWF Only', brief: 'big refactor' })
  assert.deepEqual(s.read()!.labs, { megaSwarm: false, megaCook: false })
  await action(s, 'cap', '2')
  await action(s, 'lab', 'on', 'megaSwarm')
  await action(s, 'lab', 'on', 'megaCook')
  assert.deepEqual(s.read()!.labs, { megaSwarm: true, megaCook: true })
  assert.equal(s.read()!.cap, 2)
  assert.equal(s.read()!.settings.Coordinator, 'claude')
  const catalog = {
    claude: {
      models: [{ value: 'claude', name: 'Default', efforts: ['low', 'high'], hidden: false }],
    },
    codex: {
      models: [{ value: 'codex', name: 'Default', efforts: ['low', 'xhigh'], hidden: false }],
    },
    agy: {
      models: [
        { value: 'agy:gemini-4-neon-high', name: 'High', efforts: [], hidden: false },
        { value: 'agy:gemini-4-neon-xhigh', name: 'XHigh', efforts: [], hidden: false },
      ],
    },
  }
  let sawSwarmPrompt = false
  let coordEffort = ''
  let peakWorkers = 0
  let activeWorkers = 0
  let workerEffort = ''
  const swarmAdapter: Adapter = async (req) => {
    if (req.role === 'Coordinator' && req.stage === 'scope') {
      sawSwarmPrompt = req.prompt.includes('Mega-Swarm Mode') && req.prompt.includes('1–100 workers')
      coordEffort = req.settings.effort
      return {
        summary: 'parallel plan',
        workers: 6,
        tasks: Array.from({ length: 6 }, (_, i) => task(i + 1)),
      }
    }
    if (req.stage === 'work') {
      workerEffort = req.settings.effort
      activeWorkers++
      peakWorkers = Math.max(peakWorkers, activeWorkers)
      await new Promise((res) => setTimeout(res, 15))
      activeWorkers--
      return scripted(req)
    }
    return scripted(req)
  }
  await drain(s, swarmAdapter, { catalog })
  assert.equal(sawSwarmPrompt, true)
  assert.equal(coordEffort, 'high')
  await action(s, 'proceed')
  await action(s, 'approve')
  await drain(s, swarmAdapter, { catalog })
  assert.equal(peakWorkers, 6)
  assert.equal(workerEffort, 'xhigh')
  assert.equal(s.read()!.flow.stage, 'final', s.read()!.error)
  // Turning Labs off restores base settings without modifying workflow profile
  await action(s, 'lab', 'off', 'megaSwarm')
  await action(s, 'lab', 'off', 'megaCook')
  assert.equal(s.read()!.cap, 2)
  assert.equal(s.read()!.settings.Coordinator, 'claude')
  await action(s, 'approve')
  // New run always resets Labs to OFF
  await s.start({ profile: 'SAW Only', brief: 'fresh' })
  assert.deepEqual(s.read()!.labs, { megaSwarm: false, megaCook: false })
})
