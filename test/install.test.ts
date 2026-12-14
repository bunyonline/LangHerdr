import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// Exercise the real installer without contacting a live window or downloading packages.
test('install from stock sheet layout, check before activation, upgrade without switching and protect custom mods', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'langherdr-install-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const put = (file: string, text: string) => writeFileSync(join(home, file), text, { mode: 0o755 })
  const read = (file: string) => readFileSync(join(home, file), 'utf8')
  const dir = (path: string) => mkdirSync(join(home, path), { recursive: true })
  dir('layouts')
  const main = JSON.stringify({ id: 'root', children: [{ content: { mod: 'sheet-tabs' } }] })
  put('layouts/main.json', main)
  for (const name of [
    'workspace-chrome',
    'workspace-status',
    'spaces',
    'pane',
    'files',
    'changes',
    'new-menu',
    'tabs',
  ]) {
    dir('mods/' + name)
    put('mods/' + name + '/main.js', '')
  }
  put('mods/tabs/main.js', 'init() {\nreturn h_flex().size_full().min_w(0).px(10)\nmod: "new-menu"')
  put('mods/new-menu/main.js', '167 + Math.max(1,2)\n  .child(this.row("terminal", icon))')
  put('npm', '#!/bin/sh\nexit 0\n')
  put(
    'herdr-app',
    `#!/bin/sh
echo "$@" >> "$HERDR_APP_HOME/actions"
if [ "$1" = "check" ]; then
  test -f "$2/main.js" && test "$(basename "$2")" != "$FAIL_MOD"
else
  test "$2" = layout.switch && test -f "$HERDR_APP_HOME/layouts/langherdr.json"
fi
`,
  )
  const run = (fail = '') =>
    execFileSync(process.execPath, ['scripts/install.ts'], {
      env: { ...process.env, HERDR_APP_HOME: home, PATH: home + ':' + process.env.PATH, FAIL_MOD: fail },
      stdio: 'pipe',
    })
  assert.throws(() => run('langherdr-tabs'))
  assert.equal(existsSync(join(home, 'mods/langherdr')), false)
  assert.equal(existsSync(join(home, 'layouts/langherdr.json')), false)
  put('actions', '')
  run()
  const calls = read('actions').trim().split('\n')
  assert.equal(calls.length, 6)
  assert.equal(calls.at(-1), 'do layout.switch {"name":"langherdr"}')
  assert.match(read('mods/langherdr-tabs/main.js'), /watchDesk\(this,cx\)/)
  assert.match(read('mods/langherdr-new-menu/main.js'), /tab.new/)
  assert.ok(read('mods/langherdr-sidebar/agents-core.js').includes('buildView'))
  assert.match(read('mods/langherdr-sidebar/LICENSE'), /Apache License/)
  const path = 'layouts/langherdr.json'
  const layout = read(path)
  assert.doesNotMatch(layout, /subagent-workflow|workflow-studio|my-workspace-chrome|claude-usage/)
  put(path, layout.replace('langherdr-sidebar', 'subagent-workflow'))
  put('actions', '')
  run()
  assert.equal(read(path), layout)
  assert.doesNotMatch(read('actions'), /layout.switch/)
  assert.equal(read('layouts/main.json'), main)
  rmSync(join(home, 'mods/langherdr-sidebar/.langherdr-install'))
  assert.throws(() => run(), /Unmanaged mod/)
})
