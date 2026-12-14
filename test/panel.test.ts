import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { git } from '../src/project.ts'

// Render the real view's event handlers with lightweight GPUI builders. Use the actual CLI,
// detached driver, SQLite and readTextFile bridge for the entire scripted conversation.
const clicks = new Map<string, (e: unknown, cx: unknown) => void>()
const checks = new Map<string, boolean>()
const texts = new Map<string, string>()
const borders = new Map<string, string>()
const notices: Array<{ level: string; title: string; body: string }> = []
let focused = 0
function builder() {
  let id = ''
  const obj: any = new Proxy(
    {},
    {
      get(_, key) {
        return (...args: any[]) => {
          if (key === 'id') id = args[0]
          if (key === 'on_click') clicks.set(id, args[0])
          if (key === 'child' && typeof args[0] === 'string' && id) texts.set(id, args[0])
          if (key === 'border_color' && typeof args[0] === 'string' && id) borders.set(id, args[0])
          return obj
        }
      },
    },
  )
  return obj
}
const root = mkdtempSync(join(tmpdir(), 'lh-panel-'))
test.after(() => rmSync(root, { recursive: true, force: true }))
// Fake the terminal service, keeping actual graph, CLI, database, Git and panel.
writeFileSync(
  join(root, 'hc'),
  `#!/usr/bin/env node
const fs=require('fs'), path=require('path')
const args=process.argv.slice(2)
function opt(k){return args[args.indexOf(k)+1]}
const fname=address=>path.join(__dirname,address)
function submit(t){
 const turnFile=path.join(t.dir,'turn.json')
 const turn=fs.existsSync(turnFile)?JSON.parse(fs.readFileSync(turnFile,'utf8')):null
 const stage=turn?turn.stage:fs.readFileSync(path.join(t.dir,'stage'),'utf8')
 const result={summary:'ok'}
 if(stage==='scope')Object.assign(result,{workers:1,tasks:[{title:'note',criteria:'add a note',dependsOn:[],files:['note.txt']}]})
 if(stage==='work')fs.writeFileSync(path.join(t.cwd,'note.txt'),'example')
 if(stage==='verify')result.findings=[]
 const out=turn?'result-'+turn.id+'.json':'result.json'
 fs.writeFileSync(path.join(t.dir,out),JSON.stringify(result))
}
let t
if(args[0]==='read'){
 process.stdout.write('steady-screen\\n')
 process.exit(0)
}
if(args[0]==='run'){
 const labels=Object.fromEntries(args.flatMap((v,i)=>v==='--label'?[args[i+1].split('=')]:[]))
 if(labels['herdr.space']||labels['herdr.tab']||labels['langherdr.space']!=='spFixture'||labels['langherdr.tab']!=='tbFixture'||!args.includes('--no-parent'))process.exit(2)
 const dir=JSON.parse(opt('--mcp-config')).mcpServers.langherdr.args[1]
 t={dir,cwd:opt('--cwd'),address:'t'+Date.now(),labels,state:'live',status:{state:'done'},turn:1}
 if(fs.existsSync(path.join(dir,'requested')))submit(t)
}else{
 t=JSON.parse(fs.readFileSync(fname(args[0]==='send'?args.at(-2):args[1])))
 if(args[0]==='kill')t.state='finished'
 if(args[0]==='send'){if(args.includes('--if'))process.exit(2);t.turn=(t.turn||0)+1;submit(t)}
}
fs.writeFileSync(fname(t.address),JSON.stringify(t))
console.log(JSON.stringify(t))
`,
)
chmodSync(join(root, 'hc'), 0o700)
process.env.PATH = root + ':' + process.env.PATH
process.env.LANGHERDR_HOME = join(root, 'data')
const project = join(root, 'project')
git(root, ['init', '-q', project])
writeFileSync(join(project, 'example.txt'), 'example\n')
git(project, ['add', 'example.txt'])
git(project, ['-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'initial'])
const command = promisify(execFile)
const ui = {
  builder,
  checkbox(id: string) {
    const box = builder()
    return {
      accessibility_label() {
        return this
      },
      checked(value: boolean) {
        checks.set(id, value)
        return this
      },
      cursor_pointer() {
        return this
      },
      on_change(fn: (checked: boolean, cx: unknown) => void) {
        clicks.set(id, (_, cx) => fn(!checks.get(id), cx))
        return box
      },
    }
  },
  focus: () => {
    focused++
  },
  notify: (n: { level: string; title: string; body: string }) => {
    notices.push(n)
  },
  read: async (file: string) => {
    try {
      return readFileSync(file, 'utf8')
    } catch {
      return null
    }
  },
  exec: async (bin: string, args: string[]) => ({ code: 0, ...(await command(bin, args)) }),
}
Object.assign(globalThis, { fakePanel: ui })
const hooks = registerHooks({
  resolve(name, ctx, next) {
    if (['gpui-kit', 'gpui-base', 'herdr'].includes(name)) return { url: 'mock:' + name, shortCircuit: true }
    return next(name, ctx)
  },
  load(url, ctx, next) {
    if (!url.startsWith('mock:')) return next(url, ctx)
    return {
      format: 'module',
      shortCircuit: true,
      source:
        'const f=globalThis.fakePanel; export class View{}; export const div=f.builder,svg=f.builder,h_flex=f.builder,v_flex=f.builder,' +
        'Checkbox={new:f.checkbox},Textarea={new:f.builder},TextareaState={new(){let v="";return {value:()=>v,set_value:s=>v=s,focus:f.focus}}},' +
        'theme=()=>({blocked:"#ff453a",accent:"#0a84ff",border:"#333",raised:"#222",surface:"#111",foreground:"#fff",muted:"#888",solid:"#0a84ff",solid_foreground:"#fff"}),checking=()=>true,exec=f.exec,notify=f.notify,shared=()=>"langherdr",openOverlay=()=>{},closeOverlay=()=>{},panes=()=>[],run=()=>{},props=()=>({}),spaces=()=>[{active:true,id:"spFixture",tabs:[{active:true,id:"tbFixture"}]}],readTextFile=f.read;',
    }
  },
})
const Panel = (await import('../mod/main.js')).default
hooks.deregister()

test('panel buttons, progress tab, duplicate decisions and detached restarts', async () => {
  let pending = Promise.resolve()
  const cx = {
    notify() {},
    spawn(fn: any) {
      pending = fn(cx)
    },
  }
  const panel: any = new Panel()
  panel.init({}, cx)
  panel.inspect(cx, project)
  await pending
  async function click(id: string, twice = false) {
    clicks.clear()
    panel.render(cx)
    const fn = clicks.get(id)
    assert.ok(fn, 'missing ' + id + ' ' + panel.error)
    fn({}, cx)
    if (twice) fn({}, cx)
    await pending
    assert.equal(panel.error, '')
  }
  async function wait(stage: string) {
    for (let i = 0; i < 140; i++) {
      panel.poll(cx)
      await pending
      assert.equal(panel.run?.error, undefined)
      if (panel.run?.flow.stage === stage && (panel.run.flow.waiting || stage === 'complete')) return
      await delay(100)
    }
    assert.fail('Did not reach ' + stage + ' from ' + panel.run?.flow.stage)
  }
  await click('start', true)
  assert.equal(panel.run.discussing, true)
  const multi = structuredClone(panel.run)
  multi.flow.path = [
    'scope',
    'brainstorm',
    'plan',
    'approval',
    'work',
    'verify',
    'pair',
    'advisor',
    'final',
    'complete',
  ]
  multi.roles['Worker 1'] = { state: 'Done' }
  clicks.clear()
  panel.workflow(multi)
  const order = [...clicks.keys()].filter((id) => /^(change-|cap)/.test(id))
  assert.deepEqual(order, [
    'change-Coordinator',
    'change-Buddy',
    'change-Advisor',
    'change-Workers',
    'cap1',
    'cap2',
    'cap3',
    'cap4',
    'cap-custom',
    'change-Worker 1',
  ])
  assert.equal(panel.run.dest.tab, 'tbFixture')
  assert.ok(!('scope' in panel.run))
  assert.ok(!('files' in panel.project))
  assert.equal(panel.run.autoApprove, false)
  await click('auto')
  assert.equal(panel.run.autoApprove, true)
  assert.equal(panel.run.discussing, true)
  await click('auto')
  assert.equal(panel.run.autoApprove, false)
  // Labs toggles stay hidden until the beaker button is clicked
  clicks.clear()
  panel.render(cx)
  assert.ok(clicks.has('labs-toggle'))
  assert.ok(!clicks.has('lab-megaSwarm'))
  await click('labs-toggle')
  clicks.clear()
  panel.render(cx)
  assert.ok(clicks.has('lab-megaSwarm'))
  assert.ok(clicks.has('lab-megaCook'))
  await click('lab-megaSwarm')
  assert.equal(panel.run.labs.megaSwarm, true)
  await click('lab-megaSwarm')
  assert.equal(panel.run.labs.megaSwarm, false)
  // Custom worker cap accepts values up to 100
  panel.run.flow.path = ['scope', 'approval', 'work', 'verify', 'final', 'complete']
  await click('cap-custom')
  panel.capInput.set_value('12')
  await click('cap-apply')
  assert.equal(panel.run.cap, 12)
  panel.run.flow.path = ['scope', 'approval', 'work', 'verify', 'final', 'complete']
  await click('cap4')
  assert.equal(panel.run.cap, 4)
  notices.length = 0
  await click('do-prepare')
  await wait('scope')
  assert.ok(
    notices.some((n) => n.title.includes('Scope ready')),
    'expected Herdr toast notification when scope became ready',
  )
  // Duplicate report box and Open Progress View button are absent; View changes sits between Progress View and Auto-Approve
  clicks.clear()
  panel.render(cx)
  assert.ok(!clicks.has('open-progress'))
  const topBar = [...clicks.keys()].filter((id) => ['Workflow', 'Progress View', 'diff', 'auto'].includes(id))
  assert.deepEqual(topBar, ['Workflow', 'Progress View', 'diff', 'auto'])
  await click('Progress View')
  assert.equal(panel.tab, 'Progress View')
  clicks.clear()
  panel.render(cx)
  assert.ok(clicks.has('send'))
  assert.ok(clicks.has('composer-model'))
  await click('Workflow')
  await click('do-proceed', true)
  await wait('test')
  assert.ok(
    notices.some((n) => n.title.includes('Final approval needed')),
    'expected Herdr toast notification when final approval became ready',
  )
  await click('diff')
  assert.equal(panel.tab, 'View changes')
  assert.match(panel.patch, /note.txt/)
  await click('Workflow')
  const selected = () => {
    checks.clear()
    panel.render(cx)
    return [...checks].filter(([, on]) => on).map(([id]) => id)
  }
  assert.deepEqual(selected(), ['step-commit'])
  await click('step-merge')
  assert.deepEqual(selected(), ['step-commit', 'step-push', 'step-pr', 'step-merge'])
  await click('step-push')
  assert.deepEqual(selected(), ['step-commit'])
  await click('step-pr')
  assert.deepEqual(selected(), ['step-commit', 'step-push', 'step-pr'])
  // Preview uses the real CLI and an offline GitHub metadata fixture.
  git(project, ['config', 'user.name', 'Fixture'])
  git(project, ['config', 'user.email', 'test@example.invalid'])
  git(project, ['remote', 'add', 'origin', 'git@github.com:fixture/example.git'])
  const sha = git(project, ['rev-parse', 'HEAD']).trim()
  writeFileSync(
    join(root, 'gh'),
    `#!/usr/bin/env node
const endpoint=process.argv.at(-1)
if(endpoint==="repos/fixture/example") console.log(JSON.stringify({full_name:"fixture/example",default_branch:"main"}))
else if(endpoint==="repos/fixture/example/git/ref/heads/main") console.log(JSON.stringify({object:{sha:"${sha}"}}))
else process.exit(1)
`,
    { mode: 0o700 },
  )
  await click('do-preview', true)
  assert.equal(panel.run.publication.phase, 'preview')
  assert.equal(panel.run.publication.stopAfter, 'pr')
  await click('diff')
  assert.equal(panel.tab, 'View changes')
  assert.match(panel.patch, /AGENT_WORKFLOW/)
  assert.match(panel.patch, /\+example/)
  await click('Workflow')
  clicks.clear()
  panel.render(cx)
  assert.ok(clicks.has('do-publish'))
  assert.ok(!clicks.has('do-approve'))
  await click('step-commit')
  assert.equal(panel.run.publication, undefined)
  assert.deepEqual(selected(), [])
  await click('do-approve', true)
  await wait('complete')
  assert.equal(panel.run.history.filter((x: any) => x.type === 'local-approval').length, 1)
  await click('new')
  assert.equal(panel.profile, 'SAW Only')
  assert.equal(focused, 0)
})

test('model picker refreshes every provider, keeps last choices on failure and resets role overrides', async () => {
  let pending = Promise.resolve()
  const cx = {
    notify() {},
    spawn(fn: any) {
      pending = fn(cx)
    },
  }
  const panel: any = new Panel()
  panel.init({}, cx)
  panel.project = { root: '/scratch', branch: 'main', head: 'abcd' }
  let loads = 0
  panel.call = async (op: string) => {
    assert.equal(op, 'models')
    loads++
    return {
      claude: { models: [{ name: 'Fable', value: 'claude:fable', efforts: ['high'] }] },
      codex:
        loads > 1
          ? { error: 'CLI not found', models: [] }
          : {
              models: [
                { name: 'Astra', value: 'codex:astra', efforts: ['ultra', 'persistent'] },
                { name: 'Hidden', value: 'codex:other', efforts: [], hidden: true },
              ],
            },
      agy: { models: [{ name: 'Neon', value: 'agy:gemini-4-neon-high', efforts: [] }] },
    }
  }
  async function click(id: string) {
    clicks.clear()
    panel.render(cx)
    assert.ok(clicks.has(id), id)
    clicks.get(id)!({}, cx)
    await pending
  }
  await click('set-Coordinator')
  await click('model-claude:fable')
  await click('effort-high')
  assert.equal(panel.model.value(), 'claude:fable:high')
  await click('provider-agy')
  await click('model-agy:gemini-4-neon-high')
  await click('provider-codex')
  await click('model-codex:astra')
  assert.ok(!clicks.has('model-codex:other'))
  await click('hidden')
  await click('effort-ultra')
  assert.ok(clicks.has('model-codex:other'))
  await click('reload')
  assert.equal(loads, 2)
  assert.equal(panel.catalog.codex.models.length, 2)
  assert.equal(panel.settings.Coordinator, 'claude')
  await click('apply')
  assert.equal(panel.settings.Coordinator, 'codex:astra:ultra')
  panel.reset()
  assert.equal(panel.settings.Coordinator, 'claude')
})

test('agent-role presets save active workflow roles, highlight unspecified roles red with Select, and persist', async () => {
  const presetProject = join(root, 'preset-project')
  git(root, ['init', '-q', presetProject])
  writeFileSync(join(presetProject, 'example.txt'), 'example\n')
  git(presetProject, ['add', 'example.txt'])
  git(presetProject, [
    '-c',
    'user.name=test',
    '-c',
    'user.email=test@example.org',
    'commit',
    '-qm',
    'initial',
  ])
  let pending = Promise.resolve()
  const cx = {
    notify() {},
    spawn(fn: any) {
      pending = fn(cx)
    },
  }
  const panel: any = new Panel()
  panel.init({}, cx)
  panel.inspect(cx, presetProject)
  await pending
  async function click(id: string, expectError = false) {
    clicks.clear()
    texts.clear()
    borders.clear()
    panel.render(cx)
    const fn = clicks.get(id)
    assert.ok(fn, 'missing ' + id + ' ' + panel.error)
    fn({}, cx)
    await pending
    if (!expectError) assert.equal(panel.error, '')
  }
  // Start on SAW Only (Coordinator only), customize Coordinator, save preset "Fast SAW"
  panel.settings.Coordinator = 'claude:sonnet'
  await click('preset-save-open')
  panel.presetName.set_value('Fast SAW')
  await click('preset-save-confirm')
  assert.equal(panel.activePreset, 'Fast SAW')
  assert.equal(panel.presets.presets.length, 1)
  // Reload a fresh panel instance: active preset auto-applies
  const panel2: any = new Panel()
  panel2.init({}, cx)
  panel2.inspect(cx, presetProject)
  await pending
  assert.equal(panel2.activePreset, 'Fast SAW')
  assert.equal(panel2.settings.Coordinator, 'claude:sonnet')
  assert.equal(panel2.settings.Buddy, '')
  // Switch to Full MAWF+RC (requires all 4 roles): unspecified roles show red "Select"
  panel2.profile = 'Full MAWF+RC'
  clicks.clear()
  texts.clear()
  borders.clear()
  panel2.render(cx)
  assert.equal(texts.get('set-Coordinator'), 'claude:sonnet')
  for (const role of ['Buddy', 'Advisor', 'Workers']) {
    assert.equal(texts.get('set-' + role), 'Select')
    assert.equal(borders.get('set-' + role), '#ff453a')
  }
  // Starting with unspecified roles fails with a clear error
  panel2.start(cx)
  await pending
  assert.match(panel2.error, /Select a model for Buddy, Advisor, Workers/)
  // Clean up preset
  panel2.error = ''
  clicks.clear()
  panel2.render(cx)
  clicks.get('preset-delete')!({}, cx)
  await pending
  assert.equal(panel2.activePreset, '')
  assert.equal(panel2.presets.presets.length, 0)
})
