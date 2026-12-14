import { View, div, svg } from 'gpui-kit'
import { v_flex, h_flex, TextareaState, Textarea, Checkbox } from 'gpui-base'
import {
  checking,
  exec,
  notify,
  props,
  openOverlay,
  closeOverlay,
  shared,
  readTextFile,
  spaces,
  theme,
} from 'herdr'
import { profiles, labels, initial, choices } from './profiles.js'
import { node, cli } from './runtime.js'

const providers = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity' }
const providerShort = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' }
const steps = ['commit', 'push', 'pr', 'merge']
const stepNames = ['Commit', 'Push', 'Open PR', 'Merge']
const approvals = {
  commit: 'Commit locally',
  push: 'Commit and push',
  pr: 'Commit, push and open PR',
  merge: 'Commit, push, open PR and merge',
}
function requiredRoles(profile) {
  const stages = profiles[profile] ?? []
  return [
    'Coordinator',
    ...(stages.includes('brainstorm') ? ['Buddy'] : []),
    ...(stages.includes('advisor') ? ['Advisor'] : []),
    ...(stages.includes('approval') ? ['Workers'] : []),
  ]
}
function formatModel(value, megaCook = false) {
  if (!value) return 'Select'
  const [provider, model = '', effort = ''] = value.split(':')
  const head = providerShort[provider] ?? provider
  const name = model || 'Default'
  const suffix = megaCook ? ' · Max' : effort ? ' · ' + effort : ''
  return head + ' · ' + name + suffix
}
export function attentionNotice(r, projectRoot = '') {
  if (!r || !r.active) return null
  const f = r.flow
  const p = r.publication
  const projectName = (r.root || projectRoot || 'project').split('/').filter(Boolean).at(-1) || 'project'
  const automatic = Boolean(
    r.autoApprove &&
    f.waiting &&
    !f.limit &&
    (f.stage === 'scope' || f.stage === 'approval' || (f.stage === 'test' && f.path.includes('advisor'))),
  )
  if (r.error || r.exportError) {
    const err = r.error || r.exportError
    return {
      key: 'err:' + r.id + ':' + r.seq + ':' + err.slice(0, 60),
      level: 'error',
      title: 'LangHerdr · Action needed',
      body: projectName + ': ' + err.slice(0, 140),
    }
  }
  if (f.limit) {
    return {
      key: 'limit:' + r.id + ':' + f.limit + ':' + r.seq,
      level: 'warning',
      title: 'LangHerdr · Review paused',
      body:
        projectName +
        ': 3 unsuccessful rounds in ' +
        (labels[f.limit] || f.limit) +
        '. Approve 3 more rounds or review findings.',
    }
  }
  if (p?.phase === 'confirm') {
    return {
      key: 'confirm:' + r.id + ':' + p.pr + ':' + r.seq,
      level: 'info',
      title: 'LangHerdr · Confirm PR #' + p.pr,
      body: projectName + ': Confirm existing pull request before continuing.',
    }
  }
  if (p?.phase === 'stale') {
    return {
      key: 'stale:' + r.id + ':' + p.sha + ':' + r.seq,
      level: 'warning',
      title: 'LangHerdr · Approval invalidated',
      body: projectName + ': Working tree changed. Recheck changes before publishing.',
    }
  }
  if (f.waiting && !automatic && !p) {
    const baseKey = 'wait:' + r.id + ':' + f.stage + ':' + f.revision + ':' + f.version
    if (f.stage === 'scope')
      return {
        key: baseKey,
        level: 'info',
        title: 'LangHerdr · Scope ready',
        body: projectName + ': Plan is ready to review and approve next step.',
      }
    if (f.stage === 'approval')
      return {
        key: baseKey,
        level: 'info',
        title: 'LangHerdr · Plan approval needed',
        body: projectName + ': Approve the plan or request changes.',
      }
    if (f.stage === 'test' && f.path.includes('advisor'))
      return {
        key: baseKey,
        level: 'info',
        title: 'LangHerdr · Testing needed',
        body: projectName + ': Test changes and confirm before Advisor review.',
      }
    return {
      key: baseKey,
      level: 'info',
      title: 'LangHerdr · Final approval needed',
      body: projectName + ': Changes are ready for your final approval.',
    }
  }
  return null
}
const body = () => v_flex().flex_1().min_h(0).min_w(0).gap(7)
const row = () => h_flex().items_center().gap(6).min_w(0)
const label = (text, color = theme().foreground) => div().text_color(color).child(String(text))
const small = (text) => label(text, theme().muted).text_size(11)
const scroll = (id) => body().id(id).overflow_y_scrollbar().p(10)
function button(id, text, fn, primary = false, danger = false) {
  const t = theme()
  return h_flex()
    .id(id)
    .h(26)
    .px(9)
    .rounded(5)
    .items_center()
    .justify_center()
    .flex_none()
    .text_size(12)
    .font_medium()
    .border_1()
    .border_color(danger ? t.blocked : primary ? t.accent : t.border)
    .text_color(danger ? t.blocked : primary ? t.solid_foreground : t.foreground)
    .bg(danger ? (t.blocked ? t.blocked + '1f' : t.raised) : primary ? t.solid : t.raised)
    .hover((s) => s.opacity(0.8))
    .cursor_pointer()
    .on_click((_e, cx) => fn(cx))
    .child(text)
}
function iosToggle(id, title, on, fn, tip = '') {
  const t = theme()
  const track = h_flex()
    .w(34)
    .h(18)
    .rounded(9)
    .px(2)
    .flex_none()
    .items_center()
    .bg(on ? '#30d158' : (t.input ?? t.border))
  if (on) track.justify_end()
  track.child(div().size(14).rounded(7).bg('#ffffff'))
  const pill = h_flex()
    .id(id)
    .h(26)
    .pl(9)
    .pr(5)
    .gap(8)
    .rounded(13)
    .flex_none()
    .items_center()
    .border_1()
    .border_color(t.border)
    .bg(t.raised)
    .hover((s) => s.opacity(0.88))
    .cursor_pointer()
    .on_click((_e, cx) => fn(cx))
    .child(label(title).text_size(12).font_medium())
    .child(track)
  if (tip) pill.tooltip(tip)
  return pill
}
const input = (id, state, height = 62) =>
  div()
    .id(id)
    .h(height)
    .flex_none()
    .bg(theme().raised)
    .rounded(5)
    .p(5)
    .on_click(() => state.focus())
    .child(Textarea.new(state).size_full())
const pane = (id, title, subtitle = '') =>
  body()
    .id(id)
    .bg(theme().surface)
    .rounded(9)
    .gap(0)
    .border_1()
    .border_color(theme().border)
    .overflow_hidden()
    .child(
      row()
        .h(34)
        .flex_none()
        .px(10)
        .border_b_1()
        .border_color(theme().border)
        .child(label(title).font_semibold().truncate())
        .child(div().flex_1())
        .child(small(subtitle).truncate()),
    )

export default class LangHerdr extends View {
  init(_, cx) {
    this.width = 0
    this.height = 0
    this.catalog = {}
    for (const provider of Object.keys(providers)) {
      this.catalog[provider] = {
        models: choices
          .filter((v) => v.split(':')[0] === provider)
          .map((value) => ({ value, name: value.split(':')[1] || 'Harness default', efforts: [] })),
      }
    }
    this.words = TextareaState.new({ placeholder: 'Message Coordinator for the next turn…', rows: 2 })
    this.model = TextareaState.new({ placeholder: 'harness:model:effort', rows: 1 })
    this.base = TextareaState.new({ placeholder: 'Compare against HEAD or enter a Git ref', rows: 1 })
    this.capInput = TextareaState.new({ placeholder: '1–100', rows: 1 })
    this.presetName = TextareaState.new({ placeholder: 'Preset name…', rows: 1 })
    this.presets = { active: undefined, presets: [] }
    this.lastNoticeKey = ''
    this.reset()
    if (checking()) return
    const s = spaces().find((v) => v.active)
    const dir = !s?.machine && (props()?.root || s?.folder)
    if (props()?.editRole) {
      this.dialog = props().overlay
      this.task(cx, async () => {
        await this.load(props().root)
        if (this.run?.id !== props().runId) {
          closeOverlay(this.dialog)
          return
        }
        this.edit(cx, props().editRole)
      })
    } else if (dir) this.inspect(cx, dir)
    cx.timer.every(400, (c) => this.poll(c))
  }
  reset() {
    this.finalChoice = null
    this.role = null
    this.tab = 'Workflow'
    this.settings = { ...initial }
    this.activePreset = ''
    this.presetMenu = false
    this.savingPreset = false
    this.presetName.set_value('')
    this.profile = 'SAW Only'
    this.error = ''
    this.patch = ''
    this.words.set_value('')
    this.base.set_value('')
    this.capInput.set_value('')
    this.customCapOpen = false
    this.labsOpen = false
    this.choosing = false
    this.newCycle = false
    this.cancel = false
    this.applySavedActivePreset()
  }
  applySavedActivePreset() {
    const active = this.presets?.active
    if (!active) return
    const found = this.presets.presets?.find((p) => p.name === active)
    if (found) this.applyPreset(found)
  }
  applyPreset(preset) {
    if (!preset) {
      this.activePreset = ''
      this.settings = { ...initial }
      return
    }
    this.activePreset = preset.name
    this.settings = {
      Coordinator: preset.settings.Coordinator ?? '',
      Buddy: preset.settings.Buddy ?? '',
      Advisor: preset.settings.Advisor ?? '',
      Workers: preset.settings.Workers ?? '',
    }
  }
  async call(op, dir, args = {}) {
    const result = await exec(node, [cli, op, dir, JSON.stringify(args)], {
      timeout: args.kind === 'preview' ? 60000 : 30000,
    })
    if (result.code !== 0) throw Error(result.stderr.trim().split('\n').at(-1) || 'Command failed')
    return JSON.parse(result.stdout)
  }
  task(cx, fn) {
    if (this.sending) return
    this.sending = true
    this.error = ''
    cx.notify()
    cx.spawn(async (c) => {
      try {
        await fn()
      } catch (e) {
        this.error = String(e.message ?? e)
      } finally {
        this.sending = false
        c.notify()
      }
    })
  }
  async load(dir) {
    const p = await this.call('inspect', dir)
    this.project = p
    if (p.presets) {
      this.presets = p.presets
      if (!this.activePreset) this.applySavedActivePreset()
    }
    this.run = JSON.parse((await readTextFile(p.view)) ?? 'null')
    if (!this.run?.active && !(this.run?.publication && this.run.flow.stage === 'complete')) this.run = null
    this.lastNoticeKey = attentionNotice(this.run, p.root)?.key ?? ''
    this.newCycle = false
  }
  inspect(cx, dir) {
    this.task(cx, async () => {
      await this.load(dir)
    })
  }
  poll(cx) {
    if (!this.project || this.reading || this.sending) return
    const path = this.project.view
    this.reading = true
    cx.spawn(async (c) => {
      try {
        const snapshot = JSON.parse((await readTextFile(path)) ?? 'null')
        if (
          path !== this.project?.view ||
          this.sending ||
          !snapshot ||
          this.run?.updated === snapshot.updated
        )
          return
        if (this.run?.id === snapshot.id && this.run.updated > snapshot.updated) return
        if (!snapshot.active && this.run?.id !== snapshot.id) return
        if (snapshot.active) this.newCycle = false
        if (this.dialog && (!snapshot.active || snapshot.id !== props().runId)) {
          closeOverlay(this.dialog)
          return
        }
        this.run = snapshot
        const notice = attentionNotice(snapshot, this.project?.root)
        if (notice && notice.key !== this.lastNoticeKey) {
          this.lastNoticeKey = notice.key
          notify({ level: notice.level, title: notice.title, body: notice.body })
        } else if (!notice) {
          this.lastNoticeKey = ''
        }
        c.notify()
      } catch (e) {
        this.error = String(e)
        c.notify()
      } finally {
        this.reading = false
      }
    })
  }
  start(cx) {
    this.task(cx, async () => {
      const p = this.project
      const space = spaces().find((s) => s.active)
      const tab = space?.tabs.find((t) => t.active)
      if (!tab || space.machine) throw Error('Open a local workflow tab first.')
      const needed = requiredRoles(this.profile)
      const missing = needed.filter((role) => !this.settings[role]?.trim())
      if (missing.length) throw Error('Select a model for ' + missing.join(', ') + ' before starting.')
      const selected = Object.fromEntries(needed.map((role) => [role, this.settings[role]]))
      await this.call('start', p.root, {
        profile: this.profile,
        settings: selected,
        base: this.profile === 'RC Only' ? this.base.value().trim() : '',
        dest: { space: space.id, tab: tab.id, nativePanes: shared('layout') !== 'langherdr' },
      })
      this.reset()
      await this.load(p.root)
    })
  }
  saveCurrentPreset(cx) {
    const name = this.presetName.value().trim()
    const needed = requiredRoles(this.profile)
    const subset = {}
    for (const role of needed) {
      if (this.settings[role]?.trim()) subset[role] = this.settings[role].trim()
    }
    this.task(cx, async () => {
      const store = await this.call('save-preset', '', { name, settings: subset })
      this.presets = store
      this.activePreset = store.active ?? name
      this.savingPreset = false
      this.presetMenu = false
      this.presetName.set_value('')
    })
  }
  removePreset(cx, name) {
    this.task(cx, async () => {
      const store = await this.call('delete-preset', '', { name })
      this.presets = store
      if (this.activePreset === name) this.applyPreset(null)
    })
  }
  choosePreset(cx, preset) {
    this.applyPreset(preset)
    this.presetMenu = false
    this.error = ''
    cx.notify()
    this.call('select-preset', '', { name: preset ? preset.name : '' })
      .then((store) => {
        this.presets = store
      })
      .catch(() => {})
  }
  send(cx, kind, text = '', role = '', subject = this.run) {
    const { id, seq, root } = subject
    this.task(cx, async () => {
      await this.call('action', root, { id, seq, kind, text, role })
      if (['send', 'changes', 'rules'].includes(kind)) this.words.set_value('')
      this.role = null
      this.cancel = false
      this.patch = ''
      this.run = JSON.parse(await readTextFile(this.project.view))
      if (this.dialog) closeOverlay(this.dialog)
    })
  }

  refreshModels(cx) {
    if (this.refreshing) return
    this.refreshing = true
    cx.notify()
    cx.spawn(async (c) => {
      try {
        const result = await this.call('models', '')
        for (const key of Object.keys(providers)) {
          const section = result[key]
          if (section?.models?.length) this.catalog[key] = section
          else
            this.catalog[key] = {
              models: this.catalog[key].models,
              error: section?.error || 'No models returned.',
            }
        }
        this.loaded = true
      } catch {
        for (const section of Object.values(this.catalog)) section.error = 'Refresh failed.'
      } finally {
        this.refreshing = false
        c.notify()
      }
    })
  }
  edit(cx, role) {
    if (this.run?.active && !this.dialog) {
      openOverlay({
        mod: 'langherdr',
        kind: 'dialog',
        width: 640,
        height: 0.85,
        props: { root: this.run.root, runId: this.run.id, editRole: role },
      })
      return
    }
    this.role = role
    const settings = this.run?.active ? this.run.settings : this.settings
    const value = (settings[role] ?? (role.startsWith('Worker ') ? settings.Workers : '')) || ''
    this.model.set_value(value)
    const [provider, id] = value.split(':')
    this.provider = Object.hasOwn(providers, provider) ? provider : 'claude'
    this.showHidden = this.catalog[this.provider].models.some(
      (m) => m.hidden && m.value === provider + ':' + id,
    )
    this.error = ''
    if (!this.loaded) this.refreshModels(cx)
    cx.notify()
  }
  editor() {
    const panel = pane('models', 'Model · ' + this.role, 'Applies next turn')
    const section = this.catalog[this.provider]
    const options = section.models.slice()
    if (!options.some((m) => m.value === this.provider))
      options.unshift({ value: this.provider, name: 'Harness default', efforts: [] })
    const value = this.model.value().trim()
    const [provider, id, effort] = value.split(':')
    const key = id ? provider + ':' + id : provider
    const selected = options.find((m) => m.value === key)
    const apply = (cx, v) => {
      if (this.run?.active) this.send(cx, 'model', v, this.role)
      else {
        if (!/^(claude|codex|agy)(:[\w./-]{0,120}(:[\w-]+)?)?$/.test(v)) {
          this.error = 'Use harness:model:effort, for example claude:opus:high.'
          cx.notify()
          return
        }
        this.settings[this.role] = v
        this.role = null
        this.error = ''
        cx.notify()
      }
    }
    const toolbar = v_flex().flex_none().gap(8).p(10)
    const tabs = row().flex_wrap()
    for (const [key, name] of Object.entries(providers)) {
      tabs.child(
        button(
          'provider-' + key,
          name,
          (c) => {
            this.provider = key
            c.notify()
          },
          this.provider === key,
        ),
      )
    }
    toolbar.child(tabs)
    const reload = row()
      .flex_wrap()
      .child(
        button('reload', this.refreshing ? 'Refreshing…' : 'Refresh all models', (c) =>
          this.refreshModels(c),
        ),
      )
    const hidden = options.filter((m) => m.hidden).length
    if (hidden)
      reload.child(
        button('hidden', (this.showHidden ? 'Hide' : 'Show') + ' hidden (' + hidden + ')', (c) => {
          this.showHidden = !this.showHidden
          c.notify()
        }),
      )
    if (this.showHidden && hidden) toolbar.child(small('Hidden models may have restricted access.'))
    toolbar.child(reload)
    if (section.error) toolbar.child(label(section.error + ' Showing saved choices.', theme().blocked))
    panel.child(toolbar)
    const list = scroll('catalog-' + this.provider)
    for (const item of options) {
      if (item.hidden && !this.showHidden) continue
      const active = item.value === key
      list.child(
        row()
          .id('model-' + item.value)
          .h(38)
          .flex_none()
          .px(10)
          .rounded(6)
          .bg(active ? theme().raised : theme().surface)
          .cursor_pointer()
          .hover((s) => s.bg(theme().raised))
          .on_click((_e, c) => {
            this.model.set_value(item.value)
            this.error = ''
            c.notify()
          })
          .child(label(active ? '●' : '○', active ? theme().accent : theme().muted))
          .child(label(item.name).truncate().flex_1())
          .child(small(item.hidden ? 'Hidden' : item.value.split(':')[1] || 'Default').truncate()),
      )
    }
    panel.child(list)
    const footer = v_flex().flex_none().gap(7).p(10).border_t_1().border_color(theme().border)
    if (selected?.efforts.length) {
      const levels = row().flex_wrap().child(small('Effort'))
      for (const level of ['', ...selected.efforts])
        levels.child(
          button(
            'effort-' + level,
            level || 'Default',
            (c) => {
              this.model.set_value(level ? provider + ':' + (id || '') + ':' + level : key)
              c.notify()
            },
            (effort || '') === level,
          ),
        )
      footer.child(levels)
    }
    const actions = row()
      .flex_wrap()
      .child(button('apply', 'Apply', (c) => apply(c, this.model.value().trim()), true))
      .child(
        button('back', 'Back', (c) => {
          if (this.dialog) {
            closeOverlay(this.dialog)
            return
          }
          this.error = ''
          this.role = null
          c.notify()
        }),
      )
    if (this.role.startsWith('Worker '))
      actions.child(button('inherit', 'Use Workers setting', (c) => apply(c, '')))
    footer
      .child(small('Selection or custom ID · harness:model:effort'))
      .child(input('custom', this.model, 38))
      .child(actions)
    return panel.child(footer)
  }
  setup() {
    const p = this.project
    const box = pane('setup', 'New workflow', 'Live terminals')
    const list = scroll('setup-scroll')
    if (!p)
      return box.child(
        list.child(
          label(
            this.sending
              ? 'Opening repository…'
              : 'In a local shell, cd into a Git repository with a commit. Then choose + → LangHerdr.',
          ),
        ),
      )
    list
      .child(label(p.root))
      .child(small((p.branch || 'Detached') + ' · ' + p.head.slice(0, 9)))
      .child(label('Workflow profile').font_semibold())
      .child(
        button('profile', this.profile + '   ▾', (c) => {
          this.choosing = !this.choosing
          c.notify()
        }),
      )
    if (this.choosing)
      Object.keys(profiles).forEach((name, i) =>
        list.child(
          button('profile-' + i, name, (c) => {
            this.profile = name
            this.choosing = false
            c.notify()
          }),
        ),
      )
    const stages = profiles[this.profile]
    list.child(small(stages.map((s) => labels[s]).join('  →  ')))
    const presetBar = row()
      .flex_wrap()
      .child(label('Agent preset').w(94).font_medium())
      .child(
        button('preset-select', (this.activePreset || 'Default') + '   ▾', (c) => {
          this.presetMenu = !this.presetMenu
          this.savingPreset = false
          c.notify()
        }),
      )
      .child(
        button('preset-save-open', 'Save preset', (c) => {
          this.savingPreset = !this.savingPreset
          this.presetMenu = false
          if (this.savingPreset) this.presetName.set_value(this.activePreset || '')
          c.notify()
        }),
      )
    if (this.activePreset)
      presetBar.child(button('preset-delete', 'Delete', (c) => this.removePreset(c, this.activePreset)))
    list.child(presetBar)
    if (this.presetMenu) {
      const items = v_flex().flex_none().gap(4).pl(100)
      items.child(button('preset-default', 'Default', (c) => this.choosePreset(c, null), !this.activePreset))
      ;(this.presets?.presets ?? []).forEach((preset, idx) => {
        const count = Object.keys(preset.settings).length
        items.child(
          button(
            'preset-item-' + idx,
            preset.name + '  (' + count + ' ' + (count === 1 ? 'role' : 'roles') + ')',
            (c) => this.choosePreset(c, preset),
            this.activePreset === preset.name,
          ),
        )
      })
      list.child(items)
    }
    if (this.savingPreset) {
      list.child(
        row()
          .flex_wrap()
          .pl(100)
          .child(
            div()
              .id('preset-name-input')
              .w(180)
              .h(30)
              .flex_none()
              .bg(theme().raised)
              .border_1()
              .border_color(theme().border)
              .rounded(5)
              .px(6)
              .py(3)
              .on_click(() => this.presetName.focus())
              .child(Textarea.new(this.presetName).size_full()),
          )
          .child(button('preset-save-confirm', 'Save', (c) => this.saveCurrentPreset(c), true))
          .child(
            button('preset-save-cancel', 'Cancel', (c) => {
              this.savingPreset = false
              c.notify()
            }),
          ),
      )
    }
    for (const name of requiredRoles(this.profile)) {
      const value = this.settings[name]
      const missing = !value?.trim()
      list.child(
        row()
          .child(label(name).w(94))
          .child(
            button('set-' + name, missing ? 'Select' : value, (c) => this.edit(c, name), false, missing),
          ),
      )
    }
    if (this.profile === 'RC Only') list.child(small('Comparison base')).child(input('base', this.base, 36))
    list.child(button('start', 'Start session', (c) => this.start(c), true))
    list.child(small('Discuss the task in the Coordinator terminal. Project history goes in AGENT_WORKFLOW.'))
    return box.child(list)
  }
  workflow(r) {
    const f = r.flow,
      t = theme()
    const panel = body().border_1().border_color(t.border).rounded(9).gap(0).bg(t.surface).overflow_hidden()
    const tabs = row().p(7).flex_none().flex_wrap()
    for (const tab of ['Workflow', 'Progress View'])
      tabs.child(
        button(
          tab,
          tab,
          (c) => {
            this.tab = tab
            c.notify()
          },
          tab === this.tab,
        ),
      )
    tabs.child(
      button(
        'diff',
        'View changes',
        (c) => {
          this.tab = 'View changes'
          this.task(c, async () => {
            const data = await this.call('diff', r.root)
            this.patch = (data.status + '\n' + data.patch).trim() || 'No changes'
          })
        },
        this.tab === 'View changes',
      ),
    )
    if (r.active && !r.publication) {
      const labs = r.labs ?? { megaSwarm: false, megaCook: false }
      const anyLab = Boolean(labs.megaSwarm || labs.megaCook)
      tabs.child(
        iosToggle(
          'auto',
          'Auto-Approve',
          !!r.autoApprove,
          (c) => this.send(c, 'auto', r.autoApprove ? 'off' : 'on', '', r),
          'Advance planning and intermediate tests. Final approval stays manual.',
        ),
      )
      const beaker = h_flex()
        .id('labs-toggle')
        .h(26)
        .px(8)
        .gap(5)
        .rounded(13)
        .flex_none()
        .items_center()
        .justify_center()
        .border_1()
        .border_color(this.labsOpen || anyLab ? t.accent : t.border)
        .bg(t.raised)
        .text_color(this.labsOpen || anyLab ? t.accent : t.muted)
        .hover((s) => s.opacity(0.85))
        .cursor_pointer()
        .tooltip('Labs · Mega-Swarm & Mega-Cook (reset every new run)')
        .on_click((_e, c) => {
          this.labsOpen = !this.labsOpen
          c.notify()
        })
        .child(svg('mods/langherdr/beaker.svg').size(14).flex_none())
      if (!this.labsOpen && anyLab) beaker.child(div().size(6).rounded(3).bg(t.accent))
      tabs.child(beaker)
      if (this.labsOpen) {
        tabs
          .child(
            iosToggle(
              'lab-megaSwarm',
              'Mega-Swarm',
              !!labs.megaSwarm,
              (c) => this.send(c, 'lab', labs.megaSwarm ? 'off' : 'on', 'megaSwarm', r),
              'Worker cap 100 + encourages Coordinator to maximize parallel workers. Profile-agnostic; resets each run.',
            ),
          )
          .child(
            iosToggle(
              'lab-megaCook',
              'Mega-Cook',
              !!labs.megaCook,
              (c) => this.send(c, 'lab', labs.megaCook ? 'off' : 'on', 'megaCook', r),
              'Sets all agent reasoning effort to model maximum on next turn until turned off. Profile-agnostic; resets each run.',
            ),
          )
      }
    }
    panel.child(tabs)
    const list = scroll('steps-' + this.tab)
    const step = r.cancelled ? 'Cancelled' : f.limit ? 'Review paused' : r.paused ? 'Paused' : labels[f.stage]
    list.child(
      row()
        .flex_none()
        .flex_wrap()
        .child(label(f.profile + ' · ' + (r.active ? 'Locked' : 'Ended')).font_semibold())
        .child(label(step, t.accent).font_semibold()),
    )
    if (this.tab === 'View changes') {
      list.child(
        row()
          .flex_none()
          .child(label('Working tree & diff').font_medium().flex_1())
          .child(
            button('diff-refresh', this.sending ? 'Loading…' : 'Refresh', (c) =>
              this.task(c, async () => {
                const data = await this.call('diff', r.root)
                this.patch = (data.status + '\n' + data.patch).trim() || 'No changes'
              }),
            ),
          ),
      )
      list.child(
        v_flex()
          .id('changes-view')
          .flex_none()
          .min_w(0)
          .p(9)
          .rounded(7)
          .bg(t.raised)
          .border_1()
          .border_color(t.border)
          .child(label(this.patch || (this.sending ? 'Loading changes…' : 'No changes'))),
      )
    } else if (this.tab === 'Progress View') {
      if (f.proposal) list.child(label(f.proposal).flex_none())
      if (f.findings?.length) {
        list.child(label('Findings (' + f.findings.length + ')', t.blocked).font_semibold())
        for (const x of f.findings)
          list.child(label(x.severity + ' · ' + x.location + ' · ' + x.issue + ' → ' + x.resolution))
      }
      if (r.decisions?.length) {
        list.child(label('Recorded owner decisions', t.accent).font_medium())
        for (const d of r.decisions) list.child(small(d))
      }
      f.tasks.forEach((task, i) => {
        const worker = Object.keys(r.roles).find(
          (k) => r.roles[k].state === 'Running' && r.roles[k].assignment === task.title,
        )
        list
          .child(
            label(
              (task.done ? '✓ ' : worker ? '● ' : '○ ') + (i + 1) + '  ' + task.title,
              task.done ? t.muted : t.foreground,
            ),
          )
          .child(small((task.worker ?? worker ?? 'Pending') + ' · ' + (task.done || task.criteria)))
      })
      for (const item of [...r.history].reverse())
        list.child(
          small(
            item.seq +
              ' · ' +
              (item.role || item.gate || item.stage) +
              ' · ' +
              (item.automatic ? 'Auto-approved · ' : '') +
              (item.summary || item.action || item.type),
          ),
        )
    } else {
      if (r.busy)
        list.child(
          small('Waiting for ' + r.busy.roles.join(', ') + ' · check the terminals for permission prompts.'),
        )
      if (r.active && r.autoApprove && !r.publication)
        list.child(small('Automatic through testing · manual final approval'))
      this.controls(list, r)
      if (r.active && !r.publication) {
        list.child(label('Models · next workflow turn').font_medium())
        const models = [
          'Coordinator',
          ...(f.path.includes('pair') ? ['Buddy'] : []),
          ...(f.path.includes('advisor') ? ['Advisor'] : []),
          ...(f.path.includes('approval') ? ['Workers'] : []),
          ...Object.keys(r.roles).filter((k) => k.startsWith('Worker ')),
        ]
        for (const role of models) {
          const val = r.settings[role] ?? r.settings.Workers
          list.child(
            row()
              .flex_wrap()
              .child(label(role).w(90))
              .child(
                button('change-' + role, r.labs?.megaCook ? val + ' · max' : val, (c) => this.edit(c, role)),
              ),
          )
          if (role === 'Workers') {
            const controls = row().flex_wrap().child(small('Worker cap').w(90))
            if (r.labs?.megaSwarm) {
              controls
                .child(label('100 · Mega-Swarm', t.accent).font_semibold())
                .child(small('(base cap ' + r.cap + ')'))
            } else {
              for (const n of [1, 2, 3, 4])
                controls.child(
                  button('cap' + n, String(n), (c) => this.send(c, 'cap', String(n)), n === r.cap),
                )
              controls.child(
                button(
                  'cap-custom',
                  r.cap > 4 ? 'Custom (' + r.cap + ')' : 'Custom',
                  (c) => {
                    this.customCapOpen = !this.customCapOpen
                    if (this.customCapOpen) this.capInput.set_value(String(r.cap))
                    c.notify()
                  },
                  r.cap > 4 || this.customCapOpen,
                ),
              )
            }
            if (f.version) controls.child(small('Coordinator chose ' + f.workers))
            list.child(controls)
            if (!r.labs?.megaSwarm && this.customCapOpen) {
              list.child(
                row()
                  .flex_wrap()
                  .pl(96)
                  .child(
                    div()
                      .id('cap-custom-input')
                      .w(78)
                      .h(28)
                      .flex_none()
                      .bg(t.raised)
                      .border_1()
                      .border_color(t.border)
                      .rounded(5)
                      .px(6)
                      .py(2)
                      .on_click(() => this.capInput.focus())
                      .child(Textarea.new(this.capInput).size_full()),
                  )
                  .child(
                    button(
                      'cap-apply',
                      'Apply',
                      (c) => {
                        const raw = this.capInput.value().trim()
                        const n = Number(raw)
                        if (!Number.isInteger(n) || n < 1 || n > 100) {
                          this.error = 'Enter a whole number between 1 and 100.'
                          c.notify()
                          return
                        }
                        this.customCapOpen = false
                        this.send(c, 'cap', String(n), '', r)
                      },
                      true,
                    ),
                  ),
              )
            }
          }
        }
      }
      for (const stage of f.path)
        list.child(
          label((stage === f.stage ? '●  ' : '    ') + labels[stage], stage === f.stage ? t.accent : t.muted),
        )
      for (const key of Object.keys(f.failures))
        list.child(small(labels[key] + ' · ' + f.failures[key] + ' / 3 unsuccessful'))
      list.child(
        small(f.tasks.filter((task) => task.done).length + ' / ' + f.tasks.length + ' tasks complete'),
      )
    }
    panel.child(list)
    if (r.active && !r.discussing && !r.publication) panel.child(this.composer(r))
    return panel
  }
  composer(r) {
    const t = theme()
    const f = r.flow
    const coordModel = r.settings?.Coordinator || ''
    const megaCook = Boolean(r.labs?.megaCook)
    const sendTip =
      f.stage === 'scope' && f.waiting
        ? 'Revise plan with feedback'
        : 'Schedule message for Coordinator next turn'
    const footer = h_flex()
      .items_center()
      .gap(6)
      .min_w(0)
      .child(
        h_flex()
          .id('composer-model')
          .h(24)
          .px(8)
          .gap(5)
          .rounded(12)
          .flex_none()
          .items_center()
          .bg(t.surface)
          .border_1()
          .border_color(megaCook ? t.accent : t.border)
          .cursor_pointer()
          .hover((s) => s.opacity(0.85))
          .tooltip('Next-turn Coordinator model · click to change')
          .on_click((_e, c) => this.edit(c, 'Coordinator'))
          .child(
            div()
              .size(6)
              .rounded(3)
              .flex_none()
              .bg(megaCook ? t.accent : (t.muted ?? t.dim)),
          )
          .child(
            label(formatModel(coordModel, megaCook), megaCook ? t.accent : t.foreground)
              .text_size(11.5)
              .font_medium()
              .truncate(),
          )
          .child(small('▾')),
      )
    if (r.queued?.length) footer.child(small(r.queued.length + ' queued').flex_none())
    footer
      .child(div().flex_1())
      .child(
        h_flex()
          .id('rules')
          .h(24)
          .px(8)
          .rounded(12)
          .flex_none()
          .items_center()
          .text_size(11)
          .text_color(t.muted)
          .hover((s) => s.bg(t.hover ?? t.surface).text_color(t.foreground))
          .cursor_pointer()
          .tooltip('Save input text as persistent review guidance')
          .on_click((_e, c) => this.send(c, 'rules', this.words.value(), '', r))
          .child('Guidance'),
      )
      .child(
        h_flex()
          .id('send')
          .size(26)
          .rounded(13)
          .flex_none()
          .items_center()
          .justify_center()
          .bg(t.accent ?? t.solid)
          .text_color(t.solid_foreground)
          .text_size(13)
          .font_bold()
          .hover((s) => s.opacity(0.85))
          .cursor_pointer()
          .tooltip(sendTip)
          .on_click((_e, c) => this.send(c, 'send', this.words.value(), '', r))
          .child('→'),
      )
    return v_flex()
      .flex_none()
      .px(8)
      .pb(8)
      .pt(4)
      .border_t_1()
      .border_color(t.border)
      .child(
        v_flex()
          .id('composer')
          .bg(t.raised)
          .border_1()
          .border_color(t.border)
          .rounded(14)
          .px(11)
          .pt(8)
          .pb(7)
          .gap(6)
          .child(
            div()
              .id('message')
              .h(42)
              .w_full()
              .on_click(() => this.words.focus())
              .child(Textarea.new(this.words).size_full()),
          )
          .child(footer),
      )
  }
  finalSteps(messages, r) {
    const key = r.id + '/' + r.flow.revision
    const selected =
      r.publication?.stopAfter ?? (this.finalChoice?.key === key ? this.finalChoice.step : 'commit')
    const options = row().flex_wrap().gap(10)
    const t = theme()
    steps.forEach((step, i) => {
      const checked = i <= steps.indexOf(selected)
      const name = stepNames[i]
      const box = h_flex()
        .w(15)
        .h(15)
        .rounded(4)
        .items_center()
        .justify_center()
        .border_1()
        .border_color(checked ? t.accent : t.border)
        .bg(checked ? t.accent : t.raised)
      if (checked) box.child(label('✓', t.solid_foreground).font_semibold())
      options.child(
        Checkbox.new('step-' + step)
          .accessibility_label(name)
          .checked(checked)
          .cursor_pointer()
          .on_change((on, c) => {
            if (this.sending) return
            this.finalChoice = { key, step: on ? step : (steps[i - 1] ?? '') }
            if (r.publication) this.send(c, 'discard', '', '', r)
            else c.notify()
          })
          .child(row().h(28).child(box).child(label(name))),
      )
    })
    messages.child(options)
    return selected
  }
  controls(messages, r) {
    const f = r.flow
    if (r.savedTrees?.length) messages.child(small('Preserved worker checkouts · ' + r.savedTrees.join(', ')))
    if (r.active && r.discussing && r.sessions?.Coordinator?.model !== r.settings.Coordinator)
      messages.child(
        label(
          'Restart the Coordinator for the new model, then restate the scope. Earlier terminal messages stay in the old harness.',
          theme().accent,
        ),
      )
    else if (r.active && r.discussing)
      messages.child(
        label('Talk to the Coordinator in its terminal. When you agree on the scope, request a plan here.'),
      )
    if (f.limit)
      messages.child(label('Three unsuccessful rounds. Review findings before continuing.', theme().blocked))
    const p = r.publication
    const final = f.waiting && (f.stage === 'final' || (f.stage === 'test' && f.profile === 'SAW Only'))
    const choice =
      r.active && final && (!p || (p.phase === 'preview' && p.stopAfter)) && !r.paused
        ? this.finalSteps(messages, r)
        : ''
    if (p) {
      const titles = {
        preview: 'Review publication',
        commit: 'Saving local commit',
        committed: 'Committed locally',
        pushed: 'Pushed · no PR opened',
        opened: 'PR open · merge left to you',
        push: 'Push approved commit',
        create: 'Create pull request',
        confirm: 'Existing PR · confirm before continuing',
        checks: 'GitHub checks',
        merge: 'Verify and merge',
        merged: 'Merged',
        stale: 'Approval invalidated',
      }
      messages
        .child(
          label(
            titles[p.phase] + (p.repo ? ' · ' + p.repo + ' → ' + p.branch : ' · Local only'),
            theme().accent,
          ),
        )
        .child(small('Base ' + p.base))
        .child(small('Commit ' + p.sha))
        .child(small('Branch ' + p.head))
      if (p.phase === 'preview' && !p.stopAfter)
        messages.child(small('Return to review to select the publication steps.'))
      if (p.phase === 'preview' && p.stopAfter === 'commit')
        messages.child(small('Creates a new local branch. Your current branch and index stay unchanged.'))
      if (p.pr) messages.child(label('https://github.com/' + p.repo + '/pull/' + p.pr))
      if (p.merged) messages.child(small('Merge ' + p.merged))
      if (p.error || p.notice)
        messages.child(label(p.error || p.notice, p.error ? theme().blocked : theme().muted))
      if (p.phase === 'preview') {
        messages
          .child(
            small(
              'Includes working changes, nonignored new files and this run’s history. Check the diff for private data.',
            ),
          )
          .child(
            v_flex()
              .id('candidate-files')
              .h(88)
              .flex_none()
              .overflow_y_scrollbar()
              .child(label(p.files.join('\n'))),
          )
      } else if (r.active)
        messages.child(small('Cancel stops future actions. Existing GitHub changes remain.'))
    } else if (f.stage === 'complete')
      messages.child(label('Approved locally. No remote changes.', theme().accent))
    const actions = row().flex_wrap().flex_none()
    const add = (kind, name, text = '', primary = false) =>
      actions.child(
        button(
          'do-' + kind,
          name,
          (c) => this.send(c, kind, text === 'input' ? this.words.value() : text, '', r),
          primary,
        ),
      )
    if (r.active) {
      if (r.error || r.exportError) add('retry', 'Retry')
      else if (p) {
        if (p.phase === 'preview') {
          if (p.stopAfter) add('publish', 'Approve · ' + approvals[p.stopAfter], p.sha, true)
          add('discard', 'Back to review')
        } else if (p.phase === 'confirm')
          add(
            'confirm-pr',
            'Confirm PR #' + p.pr + (p.stopAfter === 'pr' ? ' and finish' : ' and merge'),
            String(p.pr),
            true,
          )
        else if (p.phase === 'stale') add('recheck', 'Recheck changes')
        else add('refresh', p.error ? 'Retry publication' : 'Resume / check status')
      } else if (r.discussing && !r.paused && r.sessions?.Coordinator?.model === r.settings.Coordinator)
        add('prepare', f.profile === 'RC Only' ? 'Prepare review' : 'Prepare plan', '', true)
      else if (r.paused) add('resume', 'Resume')
      else if (f.limit) add('extend', 'Allow 3 more rounds', '', true)
      else if (f.waiting) {
        if (f.stage === 'scope')
          add(
            'proceed',
            f.profile === 'RC Only'
              ? 'Start review'
              : f.path.includes('approval')
                ? f.path.includes('pair')
                  ? 'Brainstorm with Buddy'
                  : 'Review plan'
                : 'Start work',
            '',
            true,
          )
        else {
          if (f.stage === 'approval') add('approve', 'Approve plan', '', true)
          else if (f.stage === 'test' && f.path.includes('advisor')) add('approve', 'Tests passed', '', true)
          else {
            if (choice)
              add(
                'preview',
                choice === 'commit' ? 'Preview local commit' : 'Preview GitHub changes',
                choice,
                true,
              )
            else add('approve', 'Finish without commit', '', true)
            add('recheck', 'Recheck changes')
          }
          add('changes', 'Request changes', 'input')
        }
      }
      if (f.stage === 'scope' && !r.busy && !f.waiting) add('reopen', 'Restart Coordinator')
      if (!r.paused && !p) add('pause', 'Pause')
      if (r.busy) add('recover', 'Check interrupted turn')
      actions.child(
        button('cancel', this.cancel ? 'Confirm cancel' : 'Cancel', (c) => {
          if (this.cancel) this.send(c, 'cancel')
          else {
            this.cancel = true
            c.notify()
          }
        }),
      )
    } else
      actions.child(
        button(
          'new',
          'New cycle',
          (c) => {
            this.reset()
            this.newCycle = true
            c.notify()
          },
          true,
        ),
      )
    messages.child(actions)
  }
  render(cx) {
    const t = theme(),
      r = this.newCycle ? null : this.run
    const frame = v_flex()
      .id('langherdr')
      .size_full()
      .bg(t.background ?? t.surface)
      .p(8)
      .gap(7)
      .text_size(13)
      .text_color(t.foreground)
      .on_size_change((s, c) => {
        if (this.width !== s.width || this.height !== s.height) {
          this.width = s.width
          this.height = s.height
          c.notify()
        }
      })
    if (!r || this.height > 420 || this.dialog)
      frame.child(
        row()
          .flex_none()
          .child(label('LangHerdr').font_semibold())
          .child(
            small(
              this.project
                ? (this.project.branch || 'Detached') + ' · ' + this.project.root
                : 'Local workflow',
            )
              .truncate()
              .flex_1(),
          )
          .child(small(this.sending ? 'Working…' : '')),
      )
    const warning = this.error || r?.error || r?.exportError
    if (warning) frame.child(label(warning.slice(0, 320), t.blocked).flex_none())
    if (this.dialog && !this.role) return frame.child(small('Opening models…'))
    if (this.role)
      return frame.child(
        h_flex()
          .flex_1()
          .min_h(0)
          .justify_center()
          .items_stretch()
          .child(body().max_w(620).child(this.editor())),
      )
    if (!r)
      return frame.child(
        h_flex()
          .flex_1()
          .min_h(0)
          .justify_center()
          .items_stretch()
          .child(body().max_w(840).child(this.setup())),
      )
    return frame.child(this.workflow(r))
  }
}
