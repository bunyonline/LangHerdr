// Explicitly opt in with an existing test tab. Only sends a synthetic task in a new disposable repo.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git } from '../src/project.ts'
import { target, openSession, closeSession, result, runnable } from '../src/harness.ts'
import { parseModel } from '../src/runner.ts'
import { schemas } from '../src/graph.ts'
const [space, tab, model] = process.argv.slice(2)
const dest = target.parse({ space, tab })
const settings = parseModel(model)
const folder = mkdtempSync(join(tmpdir(), 'lh-probe-'))
const cwd = join(folder, 'fixture')
git(folder, ['init', '-q', cwd])
const seed = randomUUID()
const token = createHash('sha256').update(seed).digest('hex').slice(0, 12)
writeFileSync(
  join(cwd, 'fixture.test.mjs'),
  `import test from 'node:test'
import { createHash } from 'node:crypto'
test('shell probe', () => console.log(createHash('sha256').update('${seed}').digest('hex').slice(0, 12)))
`,
)
git(cwd, ['add', 'fixture.test.mjs'])
git(cwd, ['-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'fixture'])
const head = git(cwd, ['rev-parse', '--short', 'HEAD']).trim()
const req = {
  role: 'Buddy',
  cwd,
  settings,
  stage: 'brainstorm' as const,
  schema: schemas.brainstorm,
  prompt:
    'In the project root, use your shell to run node --test and git rev-parse --short HEAD. Report the 12-character token printed by the test and the short Git hash in summary. If blocked, report the error. No project edits or other actions.',
}
const s = openSession(folder, randomUUID(), dest, model, req)
console.log(s.address, folder)
const end = Date.now() + 150000
try {
  const response = schemas.brainstorm.parse(
    await runnable(async () => result(s, () => Date.now() > end)).invoke(req),
  )
  console.log(response)
  if (!response.summary.includes(token) || !response.summary.includes(head))
    throw Error('Expected both test output and Git revision')
  if (git(cwd, ['status', '--porcelain'])) throw Error('Probe modified the checkout')
} finally {
  closeSession(s)
}
