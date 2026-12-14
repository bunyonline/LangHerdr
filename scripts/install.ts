import { prepareLayout } from './layout.ts'
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  cpSync,
  renameSync,
  mkdtempSync,
  rmdirSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'

const root = resolve(import.meta.dirname, '..')
const home = process.env.HERDR_APP_HOME || join(homedir(), '.config/herdr-app')
const dest = join(home, 'mods', 'langherdr')
const data = join(home, 'data', 'langherdr')
const marker = '.langherdr-install'
const layouts = join(home, 'layouts')
const layoutFile = join(layouts, 'langherdr.json')
const previous = existsSync(layoutFile) ? readFileSync(layoutFile, 'utf8') : undefined
const template = JSON.parse(readFileSync(join(root, 'desktop/layout.json'), 'utf8'))
const existing = previous === undefined ? undefined : JSON.parse(previous)
const layout = prepareLayout(template, existing, (name) => existsSync(join(home, 'mods', name, 'main.js')))
const mods = ['langherdr', 'langherdr-agents', 'langherdr-sidebar', 'langherdr-new-menu', 'langherdr-tabs']
for (const name of mods) {
  const path = join(home, 'mods', name)
  if (existsSync(path) && !existsSync(join(path, marker))) throw Error('Unmanaged mod at ' + path)
}
if (existing && !existsSync(join(dest, marker))) throw Error('Unmanaged layout at ' + layoutFile)
const files = [
  'desktop/layout.json',
  'desktop/area.js',
  ...['main.js', 'agents-core.js', 'mod.json', 'LICENSE'].map((file) => 'desktop/sidebar/' + file),
  'desktop/main.js',
  'desktop/grid.js',
  'desktop/manager.js',
  'desktop/mod.json',
  'mod/beaker.svg',
  'mod/main.js',
  'mod/mod.json',
  'mod/profiles.js',
  'package.json',
  'package-lock.json',
  ...[
    'cli',
    'project',
    'runner',
    'graph',
    'harness',
    'publisher',
    'models',
    'presets',
    'local',
    'report',
  ].map((n) => 'src/' + n + '.ts'),
]
const hash = createHash('sha256')
for (const file of files) hash.update(readFileSync(join(root, file)))
const version = hash.digest('hex').slice(0, 16)
const runtime = join(data, version)
if (!existsSync(runtime)) {
  const temp = runtime + '.staging-' + process.pid
  mkdirSync(temp, { recursive: true, mode: 0o700 })
  for (const file of files) cpSync(join(root, file), join(temp, file))
  execFileSync(
    'npm',
    ['ci', '--omit=dev', '--prefer-offline', '--no-audit', '--no-fund', '--ignore-scripts'],
    { cwd: temp },
  )
  renameSync(temp, runtime)
}
const stage = mkdtempSync(join(data, 'stage-'))
const staged = join(stage, 'langherdr')
cpSync(join(runtime, 'mod'), staged, { recursive: true })
writeFileSync(
  join(staged, 'runtime.js'),
  'export const node=' +
    JSON.stringify(process.execPath) +
    '\nexport const cli=' +
    JSON.stringify(join(runtime, 'src', 'cli.ts')) +
    '\n',
)
// Clone the user's existing chrome at install time so shipped mods stay untouched.
const row =
  '      .child(this.row("langherdr", div().w(14).font_semibold().child("L"), "LangHerdr", () => run("tab.new", { space: space.id, name: "LangHerdr", mod: "langherdr", props: { root: panes().find(p => p.focused)?.cwd || space.folder } }), "", Boolean(space && !space.machine)))'
const desktop = join(runtime, 'desktop')
cpSync(join(desktop, 'sidebar'), join(stage, 'langherdr-sidebar'), { recursive: true })
const roster = join(stage, 'langherdr-agents')
mkdirSync(roster)
for (const file of ['main.js', 'mod.json', 'grid.js', 'area.js'])
  cpSync(join(desktop, file), join(roster, file))
for (const name of ['new-menu', 'tabs']) {
  const original = join(home, 'mods', name)
  const tmp = join(stage, 'langherdr-' + name)
  cpSync(original, tmp, { recursive: true })
  if (name === 'tabs')
    for (const file of ['manager.js', 'grid.js', 'area.js']) cpSync(join(desktop, file), join(tmp, file))
  const file = join(tmp, 'main.js')
  const src = readFileSync(file, 'utf8')
  const next =
    name === 'tabs'
      ? 'import {watchDesk} from "./manager.js";\n' +
        src
          .replace('mod: "new-menu"', 'mod: "langherdr-new-menu"')
          .replace('init() {', 'init(_,cx) { watchDesk(this,cx);')
          .replace(
            'return h_flex().size_full().min_w(0).px(10)',
            'return h_flex().size_full().on_size_change(s=>{this.lhWidth=s.width}).min_w(0).px(10)',
          )
      : src
          .replace('167 + Math.max', '198 + Math.max')
          .replace(/^( +\.child\(this\.row\("terminal".*)$/m, '$1\n' + row)
  if (
    (name === 'tabs' &&
      (!next.includes('watchDesk(this,cx)') ||
        !next.includes('this.lhWidth=s.width') ||
        !next.includes('mod: "langherdr-new-menu"'))) ||
    (name === 'new-menu' && (!next.includes(row) || !next.includes('198 + Math.max')))
  )
    throw Error('Incompatible Herdr ' + name)
  writeFileSync(file, next)
}

// Validate every candidate before replacing any live mod.
for (const name of mods) {
  const tmp = join(stage, name)
  writeFileSync(join(tmp, marker), version)
  execFileSync('herdr-app', ['check', tmp], { stdio: 'inherit' })
}
const changed = JSON.stringify(existing) !== JSON.stringify(layout)
const candidate = join(stage, 'langherdr.json')
if (changed) writeFileSync(candidate, JSON.stringify(layout, null, 2) + '\n')
const backup = join(data, 'previous-' + Date.now())
mkdirSync(backup)
const replaced: string[] = []
function verifyLayout() {
  const current = existsSync(layoutFile) ? readFileSync(layoutFile, 'utf8') : undefined
  if (current !== previous) throw Error('LangHerdr layout changed during installation. Please retry.')
}
verifyLayout()
try {
  for (const name of mods) {
    const path = join(home, 'mods', name)
    if (existsSync(path)) renameSync(path, join(backup, name))
    replaced.push(name)
    renameSync(join(stage, name), path)
  }
  if (changed) {
    verifyLayout()
    if (previous !== undefined) writeFileSync(join(backup, 'langherdr.json'), previous)
    renameSync(candidate, layoutFile)
  }
} catch (error) {
  for (const name of replaced.reverse()) {
    const path = join(home, 'mods', name)
    if (existsSync(path)) renameSync(path, join(stage, name))
    if (existsSync(join(backup, name))) renameSync(join(backup, name), path)
  }
  throw error
}
rmdirSync(stage)
console.log('Installed LangHerdr ' + version + ' in ' + dest)
if (!existing && !process.argv.includes('--no-switch')) {
  execFileSync('herdr-app', ['do', 'layout.switch', JSON.stringify({ name: 'langherdr' })], {
    stdio: 'inherit',
  })
}
