import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

test('terminal reports cannot approve, submit early, skip findings or replace an accepted review', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lh-reports-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  writeFileSync(join(dir, 'stage'), 'advisor')
  const request = (name: string, args: object) => ({
    method: 'tools/call',
    params: { name, arguments: args },
  })
  function call(...messages: object[]) {
    const input = messages.map((m, id) => JSON.stringify({ jsonrpc: '2.0', id, ...m })).join('\n') + '\n'
    return execFileSync(process.execPath, ['src/report.ts', dir], { input, encoding: 'utf8' })
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s))
  }
  const review = { summary: 'detailed critique '.repeat(300).trim(), findings: [] }
  const file = join(dir, 'result.json')
  const [list, denied, early] = call(
    { method: 'tools/list' },
    request('approve', {}),
    request('submit', review),
  )
  assert.deepEqual(
    list.result.tools.map((t: { name: string }) => t.name),
    ['submit'],
  )
  assert.equal(denied.error.code, -32601)
  assert.equal(early.result.isError, true)
  assert.equal(existsSync(file), false)
  writeFileSync(join(dir, 'requested'), '')
  const [bad, accepted, duplicate] = call(
    request('submit', { summary: 'passed' }),
    request('submit', review),
    request('submit', { ...review, summary: 'replaced' }),
  )
  assert.equal(bad.result.isError, true)
  assert.ok(!accepted.result.isError)
  assert.equal(duplicate.result.isError, true)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), review)
})

test('multi-turn sessions validate each turn against its active schema and reject duplicate turn submits', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lh-reports-multi-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  writeFileSync(join(dir, 'stage'), 'scope')
  writeFileSync(join(dir, 'multi'), '')
  const call = (...messages: object[]) => {
    const input = messages.map((m, id) => JSON.stringify({ jsonrpc: '2.0', id, ...m })).join('\n') + '\n'
    return execFileSync(process.execPath, ['src/report.ts', dir], { input, encoding: 'utf8' })
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s))
  }
  const submit = (args: object) => ({ method: 'tools/call', params: { name: 'submit', arguments: args } })
  const [early] = call(submit({ summary: 'too early' }))
  assert.equal(early.result.isError, true)
  writeFileSync(join(dir, 'turn.json'), JSON.stringify({ id: 't1', stage: 'harvest' }))
  const [ok1, dup1] = call(submit({ summary: 'User chose Option A' }), submit({ summary: 'overwrite' }))
  assert.ok(!ok1.result.isError)
  assert.equal(dup1.result.isError, true)
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'result-t1.json'), 'utf8')), {
    summary: 'User chose Option A',
  })
  writeFileSync(join(dir, 'turn.json'), JSON.stringify({ id: 't2', stage: 'verify' }))
  const [bad2, ok2] = call(
    submit({ summary: 'missing findings' }),
    submit({ summary: 'verified', findings: [] }),
  )
  assert.equal(bad2.result.isError, true)
  assert.ok(!ok2.result.isError)
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'result-t2.json'), 'utf8')), {
    summary: 'verified',
    findings: [],
  })
})
