import { areaFor } from './area.js'

// A role belongs to a run, even when a fresh CLI replaces its Coordinator.
// Herdr's adoption labels would split the focused pane, so these terminals
// are placed only in explicit composition blocks.
const baseRoles = ['Coordinator', 'Buddy', 'Advisor']
const workerPattern = /^Worker ([1-9]|[1-9]\d|100)$/
function roleRank(role) {
  const idx = baseRoles.indexOf(role)
  if (idx >= 0) return idx
  const m = workerPattern.exec(role)
  return m ? 10 + Number(m[1]) : -1
}
const MAX_GRID_WORKERS = 8
export function groupsFor(terminals, spaces, panes) {
  const groups = new Map()
  for (const t of terminals) {
    const l = t.labels
    if (t.state !== 'live' || !l?.['langherdr.run'] || !/^t[a-z0-9]+$/.test(t.address)) continue
    const role = l['langherdr.role'],
      id = l['langherdr.run'],
      tab = l['langherdr.tab']
    if (roleRank(role) < 0 || !tab) continue
    const space = spaces.find(
      (s) => s.id === l['langherdr.space'] && !s.machine && s.tabs.some((a) => a.id === tab),
    )
    const panel = panes.find((p) => p.tab === tab && p.mod === 'langherdr')
    const key = JSON.stringify([l['langherdr.space'], tab, id])
    if (!groups.has(key))
      groups.set(key, {
        id,
        tab,
        space: space?.id,
        name: space?.name || 'Detached workflow',
        panel: panel?.pane,
        roles: [],
      })
    const group = groups.get(key)
    if (!group.roles.some((item) => item.role === role))
      group.roles.push({
        role,
        address: t.address,
        model: l['langherdr.model'] ?? '',
        status: t.status || 'starting',
      })
  }
  for (const g of groups.values()) g.roles.sort((a, b) => roleRank(a.role) - roleRank(b.role))
  return [...groups.values()]
}
export function findBlock(root, id) {
  if (root?.id === id) return root
  for (const node of root?.children ?? []) {
    const match = findBlock(node, id)
    if (match) return match
  }
}
function section(id, type, weight, children) {
  return {
    id: 'lh-' + id,
    type,
    children: children.filter(Boolean),
    size: { weight },
    gap: 8,
    resizable: false,
  }
}
function agent(item, weight = 1) {
  if (!item) return null
  const { role, address } = item
  const key = role.replace(' ', '-').toLowerCase()
  const box = section(key, 'column', weight, [
    {
      id: 'lh-caption-' + key,
      type: 'block',
      size: { px: 28 },
      content: { mod: 'langherdr-agents', props: { role, address } },
    },
    { id: 'lh-terminal-' + address, type: 'block', size: { weight: 1 }, content: { terminal: address } },
  ])
  return {
    ...box,
    gap: 0,
    background: 'background',
    border: { width: 1, color: 'border' },
    focus: { border: { width: 1, color: 'accent' } },
    radius: 9,
  }
}
export function grid(main, roles, narrow) {
  const get = (role) => roles.find((item) => item.role === role)
  const coordinator = get('Coordinator'),
    buddy = get('Buddy'),
    advisor = get('Advisor')
  const workers = roles.filter((item) => item.role.startsWith('Worker ')).slice(0, MAX_GRID_WORKERS)
  const top = section('top', 'row', 35, [main, agent(buddy)])
  top.min = 260
  const left = section('left', 'column', 47, [top, agent(coordinator, 65)])
  const columns = narrow ? 2 : 4
  const rows = []
  for (let i = 0; i < workers.length; i += columns)
    rows.push(
      section(
        'row-' + i,
        'row',
        1,
        workers.slice(i, i + columns).map((w) => agent(w)),
      ),
    )
  const right = section('right', 'column', 53, [
    agent(advisor, 30),
    rows.length && section('workers', 'column', 70, rows),
  ])
  return section('desk', 'row', 1, [left, right.children.length && right])
}

// Preserve the active-tab block itself and all unrelated layout nodes, including
// user sizes, Files/Changes and the existing agents list.
export function planLayout(tree, groups, focus, narrow = false, areaAgents = [], panes = []) {
  if (!focus?.tab) return
  const body = findBlock(tree, 'work-body')
  const side = findBlock(tree, 'sidebar-lists')
  const main = findBlock(body, 'main')
  if (!main || main.content?.tab !== 'active' || !side) return
  const pos = body.children.findIndex((n) => n.id === 'main' || n.id === 'lh-desk')
  if (pos < 0) return
  const selected = groups.find((g) => g.panel && g.tab === focus.tab && g.space === focus.space)
  const desk = selected ? grid(main, selected.roles, narrow) : main
  const old = body.children[pos]
  // Terminal status updates, focus changes and new model names never rebuild the tree.
  const signature = (node) => [
    node.id,
    node.id?.startsWith('lh-') ? (node.size?.weight ?? null) : null,
    ...(node.children ?? []).map(signature),
  ]
  const currentArea = findBlock(body, 'sg-area')
  const area = currentArea && areaFor(currentArea, areaAgents, panes, focus)
  const sameArea =
    !area ||
    (Boolean(area.hidden) === Boolean(currentArea.hidden) &&
      area.active === currentArea.active &&
      JSON.stringify(signature(area)) === JSON.stringify(signature(currentArea)))
  const hasRoster = Boolean(side.children.find((n) => n.id === 'lh-roster'))
  if (sameArea && JSON.stringify(signature(desk)) === JSON.stringify(signature(old)) && !hasRoster) return
  const next = JSON.parse(JSON.stringify(tree))
  const children = findBlock(next, 'work-body').children
  children[pos] = desk
  const index = children.findIndex((n) => n.id === 'sg-area')
  if (!sameArea && index >= 0) children[index] = area
  if (hasRoster) {
    const list = findBlock(next, 'sidebar-lists')
    list.children = list.children.filter((n) => n.id !== 'lh-roster')
  }
  return next
}
