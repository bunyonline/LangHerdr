import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  lstatSync,
  realpathSync,
  renameSync,
  copyFileSync,
  readlinkSync,
  symlinkSync,
} from 'node:fs'
import { join, dirname, isAbsolute } from 'node:path'

export const digest = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
export function atomic(file: string, data: string | Buffer) {
  const tmp = file + '.' + randomUUID()
  writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' })
  renameSync(tmp, file)
}
export function git(cwd: string, args: string[], input?: string, index?: string) {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], {
    cwd,
    env: index ? { ...process.env, GIT_INDEX_FILE: index } : process.env,
    input,
    stdio: 'pipe',
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
}
export function project(dir: string) {
  if (!isAbsolute(dir)) throw Error('Choose an absolute local repository path')
  const root = realpathSync(git(dir, ['rev-parse', '--show-toplevel']).trimEnd())
  const branch = git(root, ['branch', '--show-current']).trim()
  const head = git(root, ['rev-parse', 'HEAD']).trim()
  return { root, branch, head }
}
const paths = ['--', '.', ':(exclude)AGENT_WORKFLOW']
export function diff(root: string, base: string) {
  return git(root, ['diff', '--no-ext-diff', '--no-textconv', base, ...paths])
}
function untracked(root: string) {
  return git(root, ['ls-files', '-z', '--others', '--exclude-standard', ...paths])
    .split('\0')
    .filter(Boolean)
}
export function revision(root: string) {
  const { head, branch } = project(root)
  const h = createHash('sha256')
    .update(head + ':' + branch)
    .update(git(root, ['diff', '--no-ext-diff', '--no-textconv', '--binary', head, ...paths]))
  for (const p of untracked(root)) {
    const file = join(root, p)
    h.update('\0' + p + '\0' + lstatSync(file).mode + '\0')
    if (lstatSync(file).isSymbolicLink()) h.update(readlinkSync(file))
    else if (lstatSync(file).isFile()) h.update(digest(readFileSync(file)))
    else h.update('other')
  }
  return h.digest('hex')
}
export function safe(root: string, p: string, access: 'source' | 'history' = 'source') {
  const parts = p.split('/')
  if (
    isAbsolute(p) ||
    /[\\\x00-\x1f]/.test(p) ||
    parts.some((x) => !x || x === '..' || x === '.' || /^\.git$/i.test(x))
  )
    throw Error('Unsafe file path')
  if (
    access === 'source' &&
    /^(agent_workflow|\.claude|\.codex|\.gemini|\.github|\.herdr)(\/|$)|(^|\/)(.*\.(pem|key)|credentials\.json|\.npmrc)$/i.test(
      p,
    )
  )
    throw Error('File outside source scope: ' + p)
  let file = root
  for (const part of parts) {
    file = join(file, part)
    if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error('Symlink in path: ' + p)
  }
  return file
}

// A worker starts from the current checkout, including local edits. Only its detached
// index is used for the baseline. No source content goes through the agent prompt.
export interface Tree {
  dir: string
  baseline: string
}
function snapshot(dir: string) {
  git(dir, ['add', '-A', ...paths])
  return git(dir, ['write-tree']).trim()
}
export function prepareTree(root: string, folder: string): Tree {
  const dir = join(folder, 'worker-' + randomUUID())
  const { head } = project(root)
  git(root, ['worktree', 'add', '--detach', dir, head])
  try {
    const patch = git(root, ['diff', '--binary', '--no-ext-diff', '--no-textconv', head, ...paths])
    if (patch) git(dir, ['apply', '-'], patch)
    for (const p of untracked(root)) {
      const dest = safe(dir, p, 'history')
      mkdirSync(dirname(dest), { recursive: true })
      const file = join(root, p)
      const stat = lstatSync(file)
      if (stat.isSymbolicLink()) symlinkSync(readlinkSync(file), dest)
      else if (stat.isFile()) copyFileSync(file, dest)
    }
    return { dir, baseline: snapshot(dir) }
  } catch (e) {
    git(root, ['worktree', 'remove', '--force', dir])
    throw e
  }
}

export function integrate(root: string, expected: string, trees: Tree[]) {
  const seen = new Set<string>()
  const combined = trees
    .map(({ dir, baseline }) => {
      const end = snapshot(dir)
      const args = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', baseline, end]
      for (const file of git(dir, [...args, '--name-only', '-z', ...paths])
        .split('\0')
        .filter(Boolean)) {
        if (seen.has(file)) throw Error('Worker conflict on ' + file)
        seen.add(file)
      }
      return git(dir, [...args, '--binary', ...paths])
    })
    .join('')
  if (combined) git(root, ['apply', '--check', '-'], combined)
  if (revision(root) !== expected) throw Error('Project changed before integration')
  if (combined) git(root, ['apply', '-'], combined)
  return revision(root)
}

export function historyFiles(records: Record<string, unknown>[], summary: string) {
  const files = new Map([
    ['events.jsonl', records.map((x) => JSON.stringify(x)).join('\n') + '\n'],
    ['summary.md', summary],
  ])
  for (const item of records) {
    const type = item.type === 'plan' ? 'plans' : item.type === 'review' ? 'reviews' : null
    if (type) files.set(type + '/' + item.seq + '.json', JSON.stringify(item, null, 2) + '\n')
  }
  return files
}

export function audit(root: string, id: string, records: Record<string, unknown>[], summary: string) {
  for (const [name, body] of historyFiles(records, summary)) {
    const file = safe(root, 'AGENT_WORKFLOW/runs/' + id + '/' + name, 'history')
    mkdirSync(dirname(file), { recursive: true })
    if (!name.endsWith('.json') || !existsSync(file)) atomic(file, body)
  }
}
