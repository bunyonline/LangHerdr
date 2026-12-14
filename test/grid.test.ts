import test from 'node:test'
import assert from 'node:assert/strict'
import { groupsFor, findBlock, planLayout } from '../desktop/grid.js'
const main = { id: 'main', type: 'block', content: { tab: 'active', pane: { gap: 8 } } }
const base = {
  id: 'root',
  children: [
    { id: 'sidebar-lists', children: [{ id: 'spaces' }, { id: 'agents' }] },
    { id: 'work-body', children: [main, { id: 'panel', hidden: true }] },
  ],
}
const space = { id: 'sp1', tabs: [{ id: 'tb1' }, { id: 'tb2' }] }
const panes = [
  { pane: 'p1', tab: 'tb1', mod: 'langherdr' },
  { pane: 'p2', tab: 'tb2', mod: 'langherdr' },
]
const focus = { tab: 'tb1', space: 'sp1' }
function terminal(role: string, address: string, tab = 'tb1', run = 'a') {
  return {
    address,
    state: 'live',
    labels: { 'langherdr.space': 'sp1', 'langherdr.tab': tab, 'langherdr.role': role, 'langherdr.run': run },
  }
}
const agents = [
  terminal('Worker 3', 't3'),
  terminal('Buddy', 'tb'),
  terminal('Coordinator', 'tc'),
  terminal('Advisor', 'ta'),
  terminal('Worker 2', 't2'),
  terminal('Worker 1', 't1'),
  terminal('Worker 4', 't4'),
]
test('role grid ignores focus and launch order, sizes like the reference and collapses unused regions', () => {
  const groups = groupsFor(agents, [space], panes)
  const desk = planLayout(base, groups, focus)
  assert.equal(findBlock(desk, 'lh-left').size.weight, 47)
  assert.equal(findBlock(desk, 'lh-top').size.weight, 35)
  assert.equal(findBlock(desk, 'lh-coordinator').size.weight, 65)
  assert.equal(findBlock(desk, 'lh-advisor').size.weight, 30)
  assert.equal(findBlock(desk, 'lh-workers').size.weight, 70)
  assert.deepEqual(
    findBlock(desk, 'lh-row-0').children.map((n: any) => n.id),
    ['lh-worker-1', 'lh-worker-2', 'lh-worker-3', 'lh-worker-4'],
  )
  assert.deepEqual(
    findBlock(desk, 'lh-top').children.map((n: any) => n.id),
    ['main', 'lh-buddy'],
  )
  assert.equal(planLayout(desk, groups, { ...focus, terminal: 'tb' }), undefined)
  const narrow = planLayout(desk, groups, focus, true)
  assert.equal(findBlock(narrow, 'lh-workers').children.length, 2)
  const solo = planLayout(narrow, groupsFor([terminal('Coordinator', 'tnew')], [space], panes), focus)
  assert.equal(findBlock(solo, 'lh-right'), undefined)
  assert.equal(findBlock(solo, 'lh-top').children.length, 1)
  assert.deepEqual(planLayout(solo, [], focus), base)
})
test('sidebar ownership survives a Coordinator swap and background launches do not attach to the active tab', () => {
  const second = terminal('Coordinator', 't99', 'tb2', 'b')
  const groups = groupsFor(
    [
      ...agents.filter((t) => t.address !== 'tc'),
      terminal('Coordinator', 't10'),
      second,
      { ...terminal('Worker 1', 'told'), state: 'finished' },
    ],
    [space],
    panes,
  )
  assert.equal(groups.length, 2)
  assert.equal(groups[0].roles.length, 7)
  assert.equal(groups[0].roles[0].address, 't10')
  const desk = planLayout(base, groups, { ...focus, tab: 'tb2' })
  assert.ok(findBlock(desk, 'lh-terminal-t99'))
  assert.equal(findBlock(desk, 'lh-terminal-t10'), undefined)
  const away = planLayout(desk, groups, { space: 'other', tab: 'elsewhere' })
  assert.equal(findBlock(away, 'lh-desk'), undefined)
  assert.equal(findBlock(away, 'lh-roster'), undefined)
  assert.deepEqual(findBlock(away, 'main'), main)
  assert.equal(planLayout(away, [], focus), undefined)
  // Stale lh-roster blocks from older layouts are stripped automatically.
  const stale = structuredClone(base)
  stale.children[0].children.splice(1, 0, { id: 'lh-roster' })
  const cleaned = planLayout(stale, [], focus)
  assert.equal(findBlock(cleaned, 'lh-roster'), undefined)
  assert.deepEqual(cleaned, base)
})
test('custom and mega-swarm worker counts sort numerically and cap tiled grid panes at 8', () => {
  const many = [
    terminal('Coordinator', 'tc'),
    ...Array.from({ length: 12 }, (_, i) => terminal('Worker ' + (12 - i), 'tw' + (12 - i))),
  ]
  const groups = groupsFor(many, [space], panes)
  assert.equal(groups[0].roles.length, 13)
  assert.deepEqual(
    groups[0].roles.slice(1).map((r: any) => r.role),
    Array.from({ length: 12 }, (_, i) => 'Worker ' + (i + 1)),
  )
  const desk = planLayout(base, groups, focus)
  const workerRows = findBlock(desk, 'lh-workers').children
  const tiled = workerRows.flatMap((row: any) => row.children.map((n: any) => n.id))
  assert.deepEqual(
    tiled,
    Array.from({ length: 8 }, (_, i) => 'lh-worker-' + (i + 1)),
  )
})
