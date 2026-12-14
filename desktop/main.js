import { View, div } from 'gpui-kit'
import { v_flex, h_flex } from 'gpui-base'
import { terminals, spaces, panes, focused, run, props, theme, layout } from 'herdr'
import { groupsFor, findBlock } from './grid.js'

function mark(t, status) {
  const color = status === 'error' ? t.blocked : (t[status] ?? t.dim)
  return div().size(7).rounded(4).flex_none().bg(color)
}
function text(value, color) {
  return div().text_color(color).min_w(0).truncate().child(value)
}
function select(group, item) {
  // Only a deliberate click navigates. A background click selects its controls
  // first, allowing the user to see all agents before directing input.
  if (group.panel && focused()?.tab !== group.tab) return run('pane.focus', { pane: group.panel })
  if (findBlock(layout(), 'lh-terminal-' + item.address)) return run('pane.focus', { terminal: item.address })
  run('terminal.peek', { terminal: item.address })
}
export default class WorkflowAgents extends View {
  render() {
    const t = theme(),
      all = terminals(),
      caption = props()?.role
    const focus = focused()
    if (caption) {
      const address = props().address
      const item = all.find((a) => a.address === address)
      return h_flex()
        .size_full()
        .items_center()
        .gap(8)
        .px(10)
        .bg(t.surface)
        .text_size(12)
        .child(mark(t, item?.status))
        .child(text(caption, t.foreground).font_semibold())
        .child(text(item?.labels?.['langherdr.model'] || '', t.muted).flex_1())
        .child(text(item?.status || '', t.dim))
        .id('head-' + address)
        .cursor_pointer()
        .on_click(() => run('pane.focus', { terminal: address }))
    }
    const groups = groupsFor(all, spaces(), panes())
    const list = v_flex().id('lh-roles').min_h(0).flex_1().overflow_y_scrollbar()
    for (const g of groups) {
      const count = g.roles.filter((a) => a.role !== 'Coordinator').length
      list.child(
        h_flex()
          .h(26)
          .flex_none()
          .items_center()
          .px(8)
          .gap(6)
          .child(text(g.name, t.foreground).font_medium().flex_1())
          .child(text(count + ' subagent' + (count === 1 ? '' : 's'), t.dim).text_size(11)),
      )
      for (const item of g.roles) {
        const sub = item.role !== 'Coordinator'
        const active = item.address === focus?.terminal
        const row = h_flex()
          .id('lh-agent-' + item.address)
          .h(26)
          .flex_none()
          .pl(sub ? 25 : 9)
          .pr(8)
          .gap(7)
          .items_center()
          .rounded(6)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click(() => select(g, item))
        if (active) row.bg(t.selected)
        if (sub) row.child(text('↳', t.dim))
        row
          .child(mark(t, item.status))
          .child(text(item.role, active || !sub ? t.foreground : t.muted).flex_1())
          .child(text(item.status, t.muted).text_size(11))
        list.child(row)
      }
    }
    return v_flex()
      .size_full()
      .bg(t.chrome)
      .px(8)
      .border_t(1)
      .border_color(t.border)
      .text_size(12.5)
      .child(
        h_flex()
          .px(8)
          .h(30)
          .items_center()
          .flex_none()
          .child(text('LangHerdr', t.dim).text_size(11.5).font_medium()),
      )
      .child(list)
  }
}
