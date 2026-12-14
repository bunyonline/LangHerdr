// Compatibility with pane-less agent-workflow children. The tab strip owns
// their layout too, so two independent writers can't overwrite each other.
const address = /^t[0-9a-z]{1,15}$/
const byAddress = (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)

export function areaAgents(terminals, panes) {
  const used = new Set(panes.map((p) => p.terminal))
  const result = []
  for (const t of terminals) {
    const l = t.labels
    const role = l?.['agent-workflow.role']
    if (
      t.state !== 'live' ||
      l?.['langherdr.run'] ||
      l?.['agent-workflow.panel'] !== 'agent' ||
      l['agent-workflow.place'] !== 'area' ||
      !['advisor', 'worker'].includes(role) ||
      typeof t.address !== 'string' ||
      !address.test(t.address) ||
      used.has(t.address) ||
      typeof t.parent !== 'string' ||
      !address.test(t.parent) ||
      t.parent === t.address ||
      t.parent !== l['agent-workflow.parent']
    )
      continue
    used.add(t.address)
    result.push({ terminal: t.address, parent: t.parent, role })
  }
  return result.sort((a, b) => byAddress(a.terminal, b.terminal)).slice(0, 12)
}

function grid(parent, children) {
  const section = (id, type, weight, children) => ({
    id: 'sg-area-' + id + '-' + parent,
    type,
    size: { weight },
    children,
  })
  const blocks = (role) =>
    children
      .filter((a) => a.role === role)
      .map(({ terminal }) => ({
        id: 'sg-area-b-' + terminal,
        type: 'block',
        size: { weight: 1 },
        content: { terminal },
      }))
  const advisors = blocks('advisor'),
    workers = blocks('worker')
  const rows = []
  if (advisors.length) rows.push(section('a', 'row', 2, advisors))
  if (workers.length) {
    const columns = ['wl', 'wr'].slice(0, workers.length).map((id, i) =>
      section(
        id,
        'column',
        1,
        workers.filter((_, j) => j % 2 === i),
      ),
    )
    rows.push(section('w', 'row', 3, columns))
  }
  return { id: 'sg-area-g-' + parent, type: 'column', children: rows }
}

export function areaFor(current, agents, panes, focus) {
  const parents = [...new Set(agents.map((a) => a.parent))].sort(byAddress)
  const visible = panes.filter((p) => p.tab === focus.tab && parents.includes(p.terminal))
  const id = (parent) => 'sg-area-g-' + parent
  const selected =
    visible.find((p) => p.pane === focus.pane) ??
    visible.find((p) => id(p.terminal) === current.active) ??
    visible[0]
  const focusedChild = !focus.pane && agents.find((a) => a.terminal === focus.terminal)
  const shown = focusedChild?.parent ?? selected?.terminal
  const next = {
    ...current,
    hidden: !shown,
    children: parents.map((parent) =>
      grid(
        parent,
        agents.filter((a) => a.parent === parent),
      ),
    ),
  }
  if (parents.length) next.active = id(shown ?? parents[0])
  else delete next.active
  // Never move the focused terminal between columns during an unrelated
  // completion. Reconcile its grid when keyboard focus returns to a pane.
  if (focusedChild) {
    const path = (node, target) => {
      if (node.content?.terminal === target) return node.id
      for (const c of node.children ?? []) {
        const child = path(c, target)
        if (child) return node.id + '/' + child
      }
    }
    const old = path(current, focus.terminal)
    if (old && old !== path(next, focus.terminal)) return current
  }
  return next
}
