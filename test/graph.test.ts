import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advance, fresh, ready, transition, type Flow, type Profile, type Step } from '../src/graph.ts'
import { profiles } from '../mod/profiles.js'
const pass = { summary: 'clear', findings: [] }
const finding = { location: 'a', issue: 'oops', resolution: 'fix', severity: 'Medium' }
const fail = { summary: 'issue', findings: [finding] }
const task = { title: 'prepare', files: ['a'], criteria: 'test', dependsOn: [] }
const plan = { summary: 'here', tasks: [task], workers: 4 }
const edit = { summary: 'changed' }
const answer = (f: Flow, results: unknown[], revision = f.revision): Step => ({
  kind: 'answer',
  results,
  revision,
  indices: [0],
})

for (const profile of Object.keys(profiles) as Profile[])
  test('checkpoint and resume ' + profile, async () => {
    let state = await advance(fresh(profile, 'brief', 'base'))
    const history: string[] = []
    for (let n = 0; n < 30; n++) {
      const f = state.flow
      if (f.stage === 'complete') break
      if (history.at(-1) !== f.stage) history.push(f.stage)
      const input =
        f.stage === 'scope' || f.stage === 'plan'
          ? plan
          : f.stage === 'work'
            ? edit
            : f.stage === 'brainstorm'
              ? { summary: 'ok' }
              : pass
      const step: Step = f.waiting
        ? { kind: f.stage === 'scope' ? 'proceed' : 'approve' }
        : answer(f, f.stage === 'pair' ? [pass, pass] : [input], f.stage === 'work' ? 'rev' : f.revision)
      state = await advance(f, state.checkpoint, step)
    }
    assert.equal(state.flow.stage, 'complete')
    assert.deepEqual(history, profiles[profile].slice(0, -1))
  })

function atReview(profile: Profile, stage: 'advisor' | 'pair' = 'advisor'): Flow {
  return { ...fresh(profile, 'review', 'abc'), stage, tested: 'abc', tasks: [task] }
}
for (const profile of ['Reduced MAWF+RC', 'SAW+RC', 'Full MAWF+RC', 'RC Only'] as Profile[]) {
  test('Advisor fix route ' + profile, () => {
    let f = atReview(profile)
    f = transition(f, answer(f, [fail]))
    assert.equal(f.stage, 'work')
    assert.equal(f.tested, undefined)
    f = transition(f, answer(f, [edit], 'changed'))
    f = transition(f, answer(f, [pass]))
    if (profile === 'Full MAWF+RC') {
      assert.equal(f.stage, 'pair')
      f = transition(f, answer(f, [pass, pass]))
    } else if (profile !== 'RC Only') {
      assert.equal(f.stage, 'test')
      assert.throws(() => transition(f, answer(f, [pass])))
      f = transition(f, { kind: 'approve' })
      assert.equal(f.tested, 'changed')
    }
    assert.equal(f.stage, 'advisor')
    assert.throws(() => transition(f, answer(f, [pass], 'abc')))
    assert.equal(transition(f, answer(f, [pass])).stage, 'final')
  })
}
test('joint review counts once and blocks on Low. Advisor allows Low', () => {
  const low = { ...fail, findings: [{ ...finding, severity: 'Low' }] }
  const f = atReview('Full MAWF+RC', 'pair')
  assert.throws(() => transition(f, answer(f, [pass])))
  assert.throws(() => transition(f, answer(f, [{}, pass])))
  const result = transition(f, answer(f, [low, low]))
  assert.deepEqual(result.failures, { pair: 1 })
  assert.equal(result.stage, 'work')
  const a = atReview('RC Only')
  assert.equal(transition(a, answer(a, [low])).stage, 'final')
  assert.equal(
    transition(a, answer(a, [{ ...fail, findings: [{ ...finding, severity: 'High' }] }])).stage,
    'work',
  )
})
test('third unsuccessful round interrupts, preserves evidence and requires extension', async () => {
  const f = atReview('RC Only')
  f.failures.advisor = 2
  assert.equal(transition(f, answer(f, [pass])).stage, 'final')
  const first = await advance(f)
  const paused = await advance(f, first.checkpoint, answer(f, [fail]))
  assert.equal(paused.flow.limit, 'advisor')
  await assert.rejects(advance(paused.flow, paused.checkpoint, { kind: 'approve' }))
  const resumed = await advance(paused.flow, paused.checkpoint, { kind: 'extend' })
  assert.equal(resumed.flow.stage, 'work')
  assert.equal(resumed.flow.findings.length, 1)
  assert.equal(resumed.flow.failures.advisor, 0)
})
test('fifth task waits. File conflicts and dependencies serialize even under a higher cap', () => {
  const f = fresh('Full MAWF Only', 'plan', 'a')
  f.workers = 4
  f.tasks = Array.from({ length: 6 }, (_, i) => ({ ...task, files: ['file' + i] }))
  assert.deepEqual(ready(f, 8), [0, 1, 2, 3])
  f.workers = 2
  assert.deepEqual(ready(f), [0, 1])
  f.tasks[1].files = ['file0']
  f.tasks[2].dependsOn = [1]
  assert.deepEqual(ready(f), [0, 3])
  f.tasks[0].done = 'yes'
  assert.deepEqual(ready(f), [1, 2])
})
test('custom and mega-swarm caps allow up to 100 concurrent non-conflicting tasks', () => {
  const f = fresh('Full MAWF Only', 'swarm', 'a')
  f.workers = 12
  f.tasks = Array.from({ length: 15 }, (_, i) => ({ ...task, files: ['file' + i] }))
  assert.equal(ready(f, 10).length, 10)
  assert.equal(ready(f, 100).length, 12)
})
