import { checking, shared, focused, layout, terminals, spaces, panes, exec, notify } from 'herdr'
import { areaAgents } from './area.js'
import { groupsFor, planLayout } from './grid.js'

// The installed tab strip is always mounted, including on non-workflow tabs.
// Only the displayed workflow has terminal blocks. No background dispatch
// issues a select, split, swap, resize or focus command.
export function watchDesk(view, cx) {
  if (checking()) return
  let sending = false,
    after = 0,
    previous = '',
    checked = 0
  cx.timer.every(180, () => {
    const now = Date.now()
    if (sending || now < after || shared('layout') !== 'langherdr') return
    const focus = focused()
    if (!focus) return
    const all = terminals(),
      panelList = panes()
    const groups = groupsFor(all, spaces(), panelList)
    const children = areaAgents(all, panelList)
    const narrow = view.lhWidth > 0 && view.lhWidth < 1740
    const key = JSON.stringify([
      focus.space,
      focus.tab,
      focus.pane,
      focus.terminal,
      children,
      narrow,
      groups.map((g) => [g.space, g.tab, g.panel, g.roles.map((t) => t.address)]),
    ])
    if (key === previous && now - checked < 1600) return
    checked = now
    previous = key
    const next = planLayout(layout(), groups, focus, narrow, children, panelList)
    if (!next) return
    // Deep role grids exceed the JS host argument nesting limit. Serialize one update at a time.
    sending = true
    exec('herdr-app', ['do', 'layout.set', JSON.stringify({ layout: next })], { timeout: 5000 })
      .then((r) => {
        if (r.code !== 0) throw Error(r.stderr || r.stdout)
      })
      .catch((e) => {
        after = Date.now() + 6000
        notify({ level: 'error', title: 'LangHerdr layout', body: String(e).slice(0, 180) })
      })
      .finally(() => {
        sending = false
      })
  })
}
