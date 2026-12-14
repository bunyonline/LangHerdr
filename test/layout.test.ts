import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { prepareLayout } from '../scripts/layout.ts'
import { findBlock, planLayout, groupsFor } from '../desktop/grid.js'
import { areaAgents } from '../desktop/area.js'
import { buildView, isLangHerdrTerminal } from '../desktop/sidebar/agents-core.js'

const template = JSON.parse(readFileSync(new URL('../desktop/layout.json', import.meta.url), 'utf8'))
const stock = (name: string) =>
  ['workspace-chrome', 'workspace-status', 'spaces', 'pane', 'files', 'changes'].includes(name)
const focus = { tab: 'tb1', space: 'sp1', pane: 'p1', terminal: 't1' }
const spaces = [{ id: 'sp1', name: 'Example', tabs: [{ id: 'tb1' }, { id: 'tb2' }] }]
const panes = [
  { pane: 'p1', terminal: 't1', tab: 'tb1' },
  { pane: 'p2', terminal: 't2', tab: 'tb2' },
]
const base = prepareLayout(template, undefined, stock)
function child(address: string, parent = 't1', role = 'worker') {
  return {
    address,
    parent,
    state: 'live',
    status: 'idle',
    labels: {
      'agent-workflow.panel': 'agent',
      'agent-workflow.place': 'area',
      'agent-workflow.role': role,
      'agent-workflow.parent': parent,
    },
  }
}

test('clean layout supplies sidebar, active tab, roster and background-safe role grid with only stock dependencies', () => {
  assert.equal(findBlock(base, 'agents').content.mod, 'langherdr-sidebar')
  assert.equal(findBlock(base, 'tabs').content.mod, 'langherdr-tabs')
  assert.equal(findBlock(base, 'claude-usage-strip'), undefined)
  assert.equal(findBlock(base, 'sidebar-footer').content.mod, 'workspace-chrome')
  assert.throws(() => prepareLayout(template, undefined, (name) => name !== 'pane'), /Missing Herdr mod pane/)
  const roles = ['Coordinator', 'Buddy', 'Worker 1'].map((role, i) => ({
    address: 't' + (10 + i),
    state: 'live',
    labels: {
      'langherdr.role': role,
      'langherdr.space': 'sp1',
      'langherdr.tab': 'tb1',
      'langherdr.run': 'r1',
    },
  }))
  const groups = groupsFor(roles, spaces, [{ tab: 'tb1', pane: 'p0', mod: 'langherdr' }])
  const away = planLayout(base, groups, { space: 'sp2', tab: 'tb3' })
  assert.equal(away, undefined)
  const desk = planLayout(base, groups, focus)
  assert.ok(findBlock(desk, 'lh-terminal-t12'))
  assert.equal(findBlock(desk, 'lh-roster'), undefined)
  assert.ok(findBlock(desk, 'agents'))
  assert.deepEqual(planLayout(desk, [], focus), base)
  const ordinary = { address: 't4', labels: { 'langherdr.run': 'native' } }
  assert.equal(isLangHerdrTerminal(roles[0]), true)
  assert.equal(isLangHerdrTerminal(ordinary), false)
})

test('migration is idempotent and preserves custom layout settings, optional widgets and active role blocks', () => {
  const old = prepareLayout(template, undefined, () => true)
  findBlock(old, 'agents').content.mod = 'subagent-workflow'
  findBlock(old, 'sidebar-lists').children.splice(1, 0, {
    id: 'lh-roster',
    type: 'block',
    size: { px: 120 },
    content: { mod: 'langherdr-agents' },
  })
  findBlock(old, 'sidebar-footer').content.mod = 'my-workspace-chrome'
  findBlock(old, 'sidebar').size.px = 311
  findBlock(old, 'panel').hidden = false
  const body = findBlock(old, 'work-body')
  body.children[0] = { id: 'lh-desk', children: [body.children[0]] }
  const upgraded = prepareLayout(template, old, () => true)
  assert.equal(findBlock(old, 'agents').content.mod, 'subagent-workflow')
  assert.equal(findBlock(upgraded, 'lh-roster'), undefined)
  findBlock(old, 'agents').content.mod = 'langherdr-sidebar'
  findBlock(old, 'sidebar-lists').children = findBlock(old, 'sidebar-lists').children.filter(
    (n: any) => n.id !== 'lh-roster',
  )
  assert.deepEqual(upgraded, old)
  assert.deepEqual(
    prepareLayout(template, upgraded, () => true),
    upgraded,
  )
  const portable = prepareLayout(template, upgraded, stock)
  assert.equal(findBlock(portable, 'sidebar-footer').content.mod, 'workspace-chrome')
  assert.equal(findBlock(portable, 'claude-usage-strip'), undefined)
  findBlock(old, 'agents').content.mod = 'personal-mod'
  assert.throws(() => prepareLayout(template, old, stock), /Unrecognized/)
})

test('ordinary and labeled children group under their coordinator, with advisors before workers', () => {
  const terminals = [
    child('t3'),
    child('t4', 't1', 'advisor'),
    { address: 't5', parent: 't1', state: 'live' },
  ]
  const agents = [
    { address: 't1', space: 'sp1', tab: 'tb1', pane: 'p1', status: 'idle', space_name: 'Example' },
  ]
  const { rows } = buildView({ agents, terminals, panes, spaces, sort: 'grouped', placed: ['t3', 't4'] })
  assert.deepEqual(
    rows.filter((r) => r.kind === 'sub').map((r) => r.address),
    ['t4', 't3'],
  )
  assert.equal(rows.filter((r) => r.kind === 'tree').length, 1)
  assert.equal(
    rows.filter((r) => r.kind === 'sub').some((r) => r.notPlaced),
    false,
  )
})

test('background child spawns do not switch tabs or displace focused subagents', () => {
  const children = [child('t3'), child('t4'), child('t5', 't2', 'advisor')]
  const area = areaAgents(
    [
      ...children,
      child('t1', 't2'),
      { ...child('t6'), parent: 't7' },
      { ...child('t8'), state: 'finished' },
      child('remote/t9'),
    ],
    panes,
  )
  assert.equal(area.length, 3)
  const initial = planLayout(base, [], focus, false, area, panes)
  assert.equal(findBlock(initial, 'sg-area').active, 'sg-area-g-t1')
  assert.equal(findBlock(initial, 'sg-area-wr-t1').children[0].content.terminal, 't4')
  const typing = { ...focus, pane: null, terminal: 't4' }
  const next = areaAgents(children.slice(1), panes)
  assert.equal(planLayout(initial, [], typing, false, next, panes), undefined)
  const second = planLayout(initial, [], { tab: 'tb2', pane: 'p2' }, false, next, panes)
  assert.equal(findBlock(second, 'sg-area').active, 'sg-area-g-t2')
  assert.equal(findBlock(second, 'sg-area-b-t3'), undefined)
  const away = planLayout(second, [], { tab: 'tb3' }, false, next, panes)
  assert.equal(findBlock(away, 'sg-area').hidden, true)
  assert.deepEqual(planLayout(away, [], focus, false, [], panes), base)
})

test('LangHerdr runs integrate into Agents sidebar in Grouped and Priority modes with space sub-headers', () => {
  const multiSpaces = [
    {
      id: 'sp1',
      name: 'Workstation',
      tabs: [
        { id: 'tb1', name: 'LangHerdr' },
        { id: 'tb2', name: 'Shell' },
      ],
    },
    { id: 'sp2', name: 'Remote-VPS', tabs: [{ id: 'tb3', name: 'Billing' }] },
  ]
  const multiPanes = [
    { pane: 'p0', tab: 'tb1', mod: 'langherdr' },
    { pane: 'p2', tab: 'tb2', terminal: 't50' },
    { pane: 'p3', tab: 'tb3', mod: 'langherdr' },
  ]
  const lhTerm = (
    address: string,
    role: string,
    opts: {
      space?: string
      tab?: string
      run?: string
      status?: string
      title?: string
      model?: string
    } = {},
  ) => ({
    address,
    state: 'live',
    status: opts.status ?? 'idle',
    title: opts.title ?? '',
    labels: {
      'langherdr.run': opts.run ?? 'r1',
      'langherdr.space': opts.space ?? 'sp1',
      'langherdr.tab': opts.tab ?? 'tb1',
      'langherdr.role': role,
      'langherdr.model': opts.model ?? 'claude:opus:high',
    },
  })
  const terminals = [
    lhTerm('t10', 'Coordinator', { status: 'idle', title: '✦ Fix auth flow', model: 'claude:opus:high' }),
    lhTerm('t11', 'Buddy', { status: 'idle', title: '~/code/repo', model: 'codex:o3' }),
    lhTerm('t12', 'Advisor', { status: 'idle', title: 'Review plan' }),
    lhTerm('t13', 'Worker 1', { status: 'working', title: 'Update parser' }),
    lhTerm('t14', 'Worker 2', { status: 'idle', model: 'claude:sonnet' }),
    lhTerm('t20', 'Coordinator', {
      space: 'sp2',
      tab: 'tb3',
      run: 'r2',
      status: 'blocked',
      title: 'Approve migration',
    }),
    lhTerm('t21', 'Worker 1', { space: 'sp2', tab: 'tb3', run: 'r2', status: 'idle' }),
  ]
  // Include t10 in agents() too to ensure it is deduplicated and never rendered twice.
  const agents = [
    { address: 't10', space: 'sp1', tab: 'tb1', pane: 'px', status: 'idle', space_name: 'Workstation' },
    { address: 't50', space: 'sp1', tab: 'tb2', pane: 'p2', status: 'idle', space_name: 'Workstation' },
  ]

  // 1. Grouped by space: ordinary agents and LangHerdr runs share their space header, role captions match order.
  const grouped = buildView({
    agents,
    terminals,
    panes: multiPanes,
    spaces: multiSpaces,
    sort: 'grouped',
    activeSpace: 'sp1',
    focusedTerminal: 't13',
  })
  assert.equal(grouped.empty, false)
  assert.equal(grouped.rows.filter((r) => r.kind === 'agent' && r.address === 't10').length, 0)
  assert.equal(grouped.rows.filter((r) => r.kind === 'lh' && r.address === 't10').length, 1)
  const sp1Header = grouped.rows.find((r) => r.kind === 'header' && r.id === 'sp-sp1')
  assert.ok(sp1Header && sp1Header.kind === 'header' && sp1Header.isSpace && sp1Header.active)
  const captions = grouped.rows.filter((r) => r.kind === 'caption').map((r) => [r.text, r.indent])
  assert.deepEqual(captions, [
    ['LangHerdr · coordinator', 0],
    ['LangHerdr · buddy', 1],
    ['LangHerdr · advisor', 1],
    ['LangHerdr · worker', 1],
    ['LangHerdr · coordinator', 0],
    ['LangHerdr · worker', 1],
  ])
  const lhRows = grouped.rows.filter((r) => r.kind === 'lh')
  const coord1 = lhRows.find((r) => r.address === 't10')!
  const buddy1 = lhRows.find((r) => r.address === 't11')!
  const worker1 = lhRows.find((r) => r.address === 't13')!
  const worker2 = lhRows.find((r) => r.address === 't14')!
  const coord2 = lhRows.find((r) => r.address === 't20')!
  assert.equal(coord1.name, 'Coordinator')
  assert.equal(coord1.detail, 'Fix auth flow')
  assert.equal(coord1.fold?.count, 4)
  assert.equal(coord1.fold?.color, 'working')
  assert.deepEqual(coord1.click, { action: 'langherdr', terminal: 't10', tab: 'tb1', panel: 'p0' })
  // Raw path titles fall back to the model ID.
  assert.equal(buddy1.name, 'Buddy')
  assert.equal(buddy1.detail, 'codex:o3')
  assert.equal(worker1.highlight, true)
  assert.equal(worker2.detail, 'claude:sonnet')
  // Custom tab name ("Billing") is used as Coordinator label.
  assert.equal(coord2.name, 'Billing')
  assert.equal(coord2.detail, 'Approve migration')

  // 2. Folding a LangHerdr run hides its sub-roles and keeps the Coordinator fold count.
  const folded = buildView({
    agents,
    terminals,
    panes: multiPanes,
    spaces: multiSpaces,
    sort: 'grouped',
    folded: [coord1.foldId],
  })
  assert.deepEqual(
    folded.rows.filter((r) => r.kind === 'lh').map((r) => r.address),
    ['t10', 't20', 't21'],
  )

  // 3. Priority mode: status headers wrap space sub-headers, and runs bubble by most urgent role.
  const priority = buildView({
    agents,
    terminals,
    panes: multiPanes,
    spaces: multiSpaces,
    sort: 'priority',
    activeSpace: 'sp1',
  })
  const structure = priority.rows.map((r) =>
    r.kind === 'header'
      ? `${r.isSpace ? 'space' : 'status'}:${r.label}${r.count !== null ? `(${r.count})` : ''}`
      : r.kind === 'caption'
        ? `cap:${r.text}:${r.indent}`
        : `${r.kind}:${r.address}`,
  )
  assert.deepEqual(structure, [
    'status:Needs you(1)',
    'space:Remote-VPS',
    'cap:LangHerdr · coordinator:0',
    'lh:t20',
    'cap:LangHerdr · worker:1',
    'lh:t21',
    'status:Working(1)',
    'space:Workstation',
    'cap:LangHerdr · coordinator:0',
    'lh:t10',
    'cap:LangHerdr · buddy:1',
    'lh:t11',
    'cap:LangHerdr · advisor:1',
    'lh:t12',
    'cap:LangHerdr · worker:1',
    'lh:t13',
    'lh:t14',
    'status:Idle(1)',
    'space:Workstation',
    'agent:t50',
  ])

  // 4. Collapsed rail includes LangHerdr runs alongside ordinary agents.
  const rail = buildView({ agents, terminals, panes: multiPanes, spaces: multiSpaces, collapsed: true })
  assert.deepEqual(
    rail.rows.map((r) => ('address' in r ? r.address : '')),
    ['t50', 't10', 't20'],
  )

  // 5. High worker counts (Worker 1..12) stay sorted numerically in the Agents sidebar.
  const swarmTerms = [
    lhTerm('t100', 'Coordinator', { run: 'swarm', status: 'working' }),
    ...Array.from({ length: 12 }, (_, i) =>
      lhTerm('tw' + (12 - i), 'Worker ' + (12 - i), { run: 'swarm', status: 'working' }),
    ),
  ]
  const swarmView = buildView({
    agents: [],
    terminals: swarmTerms,
    panes: multiPanes,
    spaces: multiSpaces,
    sort: 'grouped',
  })
  assert.deepEqual(
    swarmView.rows.filter((r) => r.kind === 'lh').map((r) => r.role),
    ['Coordinator', ...Array.from({ length: 12 }, (_, i) => 'Worker ' + (i + 1))],
  )
})
