import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { atomic, git, revision, safe } from './project.ts'

type Target = { repo: string; branch: string; base: string }
export type Pull = {
  number: number
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  headRefName: string
  headRefOid: string
  baseRefName: string
  baseRefOid: string
  isCrossRepository: boolean
  mergeCommit?: { oid: string } | null
  mergeStateStatus: string
  mergeable: string
  isDraft: boolean
  reviewDecision: string | null
  statusCheckRollup: {
    status?: string
    conclusion?: string
    state?: string
    name?: string
    context?: string
  }[]
}
export interface Host {
  target(): Target
  find(p: Publication): number | undefined
  push(p: Publication): void
  create(p: Publication): number
  read(p: Publication): Pull
  merge(p: Publication): void
}
export type StopAfter = 'commit' | 'push' | 'pr' | 'merge'
export const finishedPhases = ['committed', 'pushed', 'opened', 'merged']
export interface Publication extends Target {
  stopAfter: StopAfter
  id: string
  source: string
  sha: string
  head: string
  files: string[]
  phase:
    | 'preview'
    | 'commit'
    | 'committed'
    | 'push'
    | 'pushed'
    | 'create'
    | 'confirm'
    | 'opened'
    | 'checks'
    | 'merge'
    | 'merged'
    | 'stale'
  approved?: string
  pr?: number
  merged?: string
  error?: string
  notice?: string
  cleanSince?: number
}
const oid = /^[a-f0-9]{40}$/
function githubRepo(root: string) {
  if (!git(root, ['remote']).split('\n').includes('origin'))
    throw Error('No origin remote. Add a GitHub.com origin or approve locally.')
  const origins = git(root, ['remote', 'get-url', '--push', '--all', 'origin']).trimEnd().split('\n')
  const match =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(
      origins[0],
    )
  if (!match || origins.length !== 1 || match[1].split('/').some((part) => /^\.+$/.test(part)))
    throw Error('Publication requires one GitHub.com origin. Check the push URL or finish locally.')
  return match[1]
}

// All host operations use explicit repositories. Never depend on gh's default repo
// or the branch currently selected in the user's terminal.
export function github(root: string): Host {
  function run(bin: string, args: string[]) {
    try {
      return execFileSync(bin, args, {
        cwd: root,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 20000,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' },
      })
    } catch (err) {
      const e = err as { code?: string; stderr?: string }
      if (e.code === 'ENOENT') throw Error('Install ' + bin + ' to publish.')
      throw Error(
        bin + ' failed. ' + (e.stderr?.trim().slice(-320) || 'Check your GitHub login and network.'),
      )
    }
  }
  const api = (repo: string, path: string, ...args: string[]) =>
    JSON.parse(run('gh', ['api', '--hostname', 'github.com', 'repos/' + repo + path, ...args]))
  return {
    target() {
      const repo = githubRepo(root)
      const info = api(repo, '')
      if (info.full_name?.toLowerCase() !== repo.toLowerCase() || !info.default_branch)
        throw Error('GitHub repository changed. Check origin.')
      const branch = info.default_branch
      const base = api(repo, '/git/ref/heads/' + branch.split('/').map(encodeURIComponent).join('/')).object
        .sha
      if (!oid.test(base)) throw Error('Could not identify the target commit.')
      return { repo, branch, base }
    },
    find(p) {
      const head = p.repo.split('/')[0] + ':' + p.head
      const rows = api(p.repo, '/pulls?state=all&head=' + encodeURIComponent(head))
      if (!Array.isArray(rows) || rows.length > 1)
        throw Error('Ambiguous GitHub PR history. Inspect the remote branch.')
      return rows[0]?.number
    },
    push(p) {
      const ref = 'refs/heads/' + p.head
      const refs = api(p.repo, '/git/matching-refs/heads/' + p.head)
      const current = refs.find((v: { ref: string }) => v.ref === ref)
      if (current) {
        if (current.object.sha !== p.sha) throw new Stale('Publication branch changed on GitHub.')
        return
      }
      run('git', [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'credential.helper=',
        '-c',
        'credential.helper=!gh auth git-credential',
        'push',
        '--no-follow-tags',
        '--recurse-submodules=no',
        'https://github.com/' + p.repo + '.git',
        p.sha + ':' + ref,
      ])
    },
    create(p) {
      if (api(p.repo, '/git/ref/heads/' + p.head).object.sha !== p.sha)
        throw new Stale('Publication branch changed before PR creation.')
      return api(
        p.repo,
        '/pulls',
        '--method',
        'POST',
        '-f',
        'head=' + p.head,
        '-f',
        'base=' + p.branch,
        '-f',
        'title=LangHerdr · ' + p.id.slice(0, 8),
        '-f',
        'body=Approved revision ' +
          p.sha +
          '\n\n[Review record](https://github.com/' +
          p.repo +
          '/blob/' +
          p.sha +
          '/AGENT_WORKFLOW/runs/' +
          p.id +
          '/summary.md)',
      ).number
    },
    read(p) {
      return JSON.parse(
        run('gh', [
          'pr',
          'view',
          String(p.pr),
          '--repo',
          p.repo,
          '--json',
          'number,state,headRefName,headRefOid,baseRefName,baseRefOid,isCrossRepository,mergeCommit,mergeStateStatus,mergeable,isDraft,reviewDecision,statusCheckRollup',
        ]),
      )
    },
    merge(p) {
      const response = api(
        p.repo,
        '/pulls/' + p.pr + '/merge',
        '--method',
        'PUT',
        '-f',
        'sha=' + p.sha,
        '-f',
        'merge_method=merge',
      )
      if (response.merged !== true) throw Error('GitHub did not confirm the merge. Check the PR.')
    },
  }
}

export function preparePublication(
  root: string,
  folder: string,
  id: string,
  source: string,
  history: Map<string, string>,
  host: Host,
  stopAfter: StopAfter,
): Publication {
  if (revision(root) !== source) throw new Stale('Checkout changed. Recheck changes before publishing.')
  const parent = git(root, ['rev-parse', 'HEAD']).trim()
  const target = stopAfter === 'commit' ? { repo: '', branch: 'HEAD', base: parent } : host.target()
  try {
    git(root, ['merge-base', '--is-ancestor', target.base, parent])
  } catch {
    throw Error('The checkout must include the latest ' + target.branch + '. Update it and rerun review.')
  }
  const temp = mkdtempSync(join(folder, 'candidate-'))
  const index = join(temp, 'index')
  const staged = (...args: string[]) => git(root, args, undefined, index)
  try {
    staged('read-tree', parent)
    staged('add', '-A', '--', '.', ':(exclude)AGENT_WORKFLOW')
    const prefix = 'AGENT_WORKFLOW/runs/' + id + '/'
    const paths: string[] = []
    for (const [name, content] of history) {
      const path = prefix + name
      if (readFileSync(safe(root, path, 'history'), 'utf8') !== content)
        throw Error('History changed: ' + name)
      paths.push(path)
    }
    staged('add', '-f', '--', ...paths)
    const tree = staged('write-tree').trim()
    const files = git(root, ['diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', target.base, tree])
      .split('\0')
      .filter(Boolean)
    for (const file of files) {
      if (/[\0-\x1f]|(^|\/)(.*\.(pem|key)|credentials\.json|\.npmrc)$/i.test(file))
        throw Error('Inspect excluded publication path: ' + file)
    }
    if (revision(root) !== source) throw new Stale('Checkout changed during preparation.')
    // A single snapshot on the target avoids publishing intermediate local
    // commits whose contents would be invisible in the approval diff.
    const sha = git(root, ['commit-tree', tree, '-p', target.base, '-m', 'LangHerdr · ' + id]).trim()
    if (!oid.test(sha)) throw Error('Invalid publication commit')
    return {
      ...target,
      stopAfter,
      source,
      id,
      sha,
      files,
      head: 'codex/langherdr-' + id + '-' + sha.slice(0, 10),
      phase: 'preview',
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

export function receipt(root: string, p: Publication, events: unknown[]) {
  const common = git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trimEnd()
  const dir = safe(common, 'langherdr/receipts/' + p.id, 'history')
  mkdirSync(dir, { recursive: true })
  atomic(join(dir, p.sha + '.json'), JSON.stringify({ publication: p, events }, null, 2) + '\n')
}

export class Stale extends Error {}
export function verifySource(root: string, p: Publication) {
  if (
    revision(root) !== p.source ||
    git(root, ['rev-parse', '--verify', p.sha + '^{commit}']).trim() !== p.sha
  )
    throw new Stale('Checkout changed. Recheck changes before publishing.')
  const prefix = 'AGENT_WORKFLOW/runs/' + p.id + '/'
  for (const file of p.files.filter((name) => name.startsWith(prefix))) {
    try {
      if (readFileSync(safe(root, file, 'history'), 'utf8') !== git(root, ['show', p.sha + ':' + file]))
        throw Error('Changed history')
    } catch {
      throw new Stale('Review record changed. Recheck before publishing.')
    }
  }
}

function checks(pr: Pull) {
  if (pr.isDraft || pr.reviewDecision === 'CHANGES_REQUESTED' || pr.reviewDecision === 'REVIEW_REQUIRED')
    return 'Waiting for GitHub review or ready-for-review status.'
  if (!Array.isArray(pr.statusCheckRollup)) throw Error('Missing GitHub checks.')
  let pending = false
  for (const check of pr.statusCheckRollup) {
    const state = check.status === 'COMPLETED' ? check.conclusion : check.state || check.status
    if (
      ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE'].includes(
        state || '',
      )
    )
      throw Error(
        'Check failed: ' + (check.name || check.context || state) + '. Resolve on GitHub and retry.',
      )
    if (!['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(state || '')) pending = true
  }
  if (pending) return 'Waiting for GitHub checks.'
  if (pr.mergeStateStatus !== 'CLEAN' || pr.mergeable !== 'MERGEABLE')
    return 'Waiting for GitHub merge requirements · ' + pr.mergeStateStatus
}

// Each call performs at most one mutation. After a crash the same phase first
// reads GitHub again, including closed PRs, before deciding whether to act.
export function publishStep(root: string, p: Publication, host: Host, now = Date.now()) {
  if (!p.approved || !['commit', 'push', 'create', 'checks', 'merge'].includes(p.phase))
    throw Error('Approval required')
  delete p.notice
  if (p.phase === 'commit') {
    verifySource(root, p)
    // Anchor the exact reviewed commit without checking out the branch or
    // changing the user's index. Reconcile a crash after ref creation.
    const ref = 'refs/heads/' + p.head
    const current = git(root, ['for-each-ref', '--format=%(objectname)', ref]).trim()
    if (current && current !== p.sha) throw new Stale('Local publication branch changed.')
    if (!current) git(root, ['update-ref', ref, p.sha, '0'.repeat(40)])
    p.phase = p.stopAfter === 'commit' ? 'committed' : 'push'
    return
  }
  if (p.stopAfter === 'commit' || (p.stopAfter === 'push' && p.phase !== 'push'))
    throw Error('That step was not approved.')
  const existing = p.stopAfter === 'push' ? undefined : (p.pr ?? host.find(p))
  if (existing) {
    const pr = host.read({ ...p, pr: existing })
    if (
      pr.number !== existing ||
      pr.isCrossRepository !== false ||
      pr.headRefName !== p.head ||
      pr.headRefOid !== p.sha ||
      pr.baseRefName !== p.branch
    )
      throw new Stale('GitHub PR head or target changed. Approval invalidated.')
    if (!p.pr) {
      p.pr = existing
      p.phase = 'confirm'
      return
    }
    if (pr.state === 'MERGED') {
      if (!pr.mergeCommit || !oid.test(pr.mergeCommit.oid)) throw Error('Waiting for GitHub merge receipt.')
      p.phase = 'merged'
      p.merged = pr.mergeCommit.oid
      return
    }
    if (pr.state !== 'OPEN' || pr.baseRefOid !== p.base)
      throw new Stale('PR closed or base changed. Recheck the revision.')
    if (p.stopAfter === 'pr') {
      p.phase = 'opened'
      return
    }
    if (p.stopAfter !== 'merge') throw Error('Merge was not approved.')
    const waiting = checks(pr)
    if (waiting || !p.cleanSince || now - p.cleanSince < 10000) {
      p.cleanSince = waiting ? undefined : p.cleanSince || now
      p.notice = waiting || 'Confirming GitHub checks before merge.'
      return
    }
    if (p.phase === 'checks') {
      p.phase = 'merge'
      return
    }
  }
  const target = host.target()
  if (target.repo !== p.repo || target.base !== p.base || target.branch !== p.branch)
    throw new Stale('GitHub origin or target changed. Approval invalidated.')
  verifySource(root, p)
  if (p.phase === 'push') {
    host.push(p)
    p.phase = p.stopAfter === 'push' ? 'pushed' : 'create'
  } else if (p.phase === 'create') {
    const number = host.create(p)
    if (!Number.isSafeInteger(number) || number < 1) throw Error('Missing PR number')
    p.pr = number
    p.phase = p.stopAfter === 'pr' ? 'opened' : 'checks'
  } else if (p.phase === 'merge' && existing && p.stopAfter === 'merge') {
    host.merge(p)
    p.phase = 'checks'
    p.notice = 'Checking the merge receipt.'
  } else throw Error('Missing PR for this approval')
}
