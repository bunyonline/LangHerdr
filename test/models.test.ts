import test from 'node:test'
import assert from 'node:assert/strict'
import { catalogs, discovery, maxEffortModel } from '../src/models.ts'
import { command } from '../src/harness.ts'
import { parseModel } from '../src/runner.ts'

test('Claude reads the initialize response without starting a turn', () => {
  const requests: object[] = []
  const p = discovery('claude', (msg) => requests.push(msg))
  p.start()
  assert.deepEqual(requests, [
    { type: 'control_request', request_id: 'list', request: { subtype: 'initialize' } },
  ])
  assert.equal(p.line('startup'), undefined)
  const result = p.line(
    JSON.stringify({
      type: 'control_response',
      response: {
        request_id: 'list',
        response: {
          models: [
            { value: 'default', displayName: 'Default' },
            { value: 'fable', displayName: 'Fable', supportedEffortLevels: ['low', 'high'] },
            { value: 'claude-opus-4-7', displayName: 'Opus 4.7' },
          ],
        },
      },
    }),
  )
  assert.deepEqual(
    result?.map((x) => x.value),
    ['claude', 'claude:fable', 'claude:claude-opus-4-7'],
  )
  assert.deepEqual(result?.[1].efforts, ['low', 'high'])
  assert.equal(requests.length, 1)
})
test('Codex paginates, deduplicates models, preserves hidden tags and routes supported efforts', () => {
  const requests: any[] = []
  const p = discovery('codex', (msg) => requests.push(msg))
  p.start()
  p.line('{"id":1,"result":{}}')
  assert.deepEqual(
    requests.map((x) => x.method),
    ['initialize', 'initialized', 'model/list'],
  )
  assert.equal(requests[2].params.includeHidden, true)
  const astra = {
    model: 'gpt-6.3-astra',
    displayName: 'Astra',
    supportedReasoningEfforts: [{ reasoningEffort: 'ultra' }, { reasoningEffort: 'persistent' }],
  }
  p.line(JSON.stringify({ id: 2, result: { data: [astra], nextCursor: 'page2' } }))
  assert.equal(requests[3].params.cursor, 'page2')
  const result = p.line(
    JSON.stringify({ id: 3, result: { data: [astra, { model: 'hidden', hidden: true }], nextCursor: null } }),
  )!
  assert.equal(result.length, 2)
  assert.equal(result[1].hidden, true)
  assert.deepEqual(result[0].efforts, ['ultra', 'persistent'])
  for (const effort of result[0].efforts) {
    const args = command(parseModel(result[0].value + ':' + effort), '', '', false, true)
    assert.ok(args.includes('model_reasoning_effort=' + JSON.stringify(effort)))
  }
})
test('Antigravity keeps all provider families and variant IDs', () => {
  const p = discovery('agy', () => assert.fail())
  p.line('Fetching available models...')
  p.line('gemini-4-neon-high\tGemini 4 Neon (High)')
  p.line('claude-opus-5-5-low\tClaude Opus 5.5 (Low)')
  assert.deepEqual(
    p.end().map((x) => x.value),
    ['agy:gemini-4-neon-high', 'agy:claude-opus-5-5-low'],
  )
})
test('one missing CLI leaves the other catalogs usable', async () => {
  const result = await catalogs(async (key) => {
    if (key === 'codex') throw Object.assign(new Error(), { code: 'ENOENT' })
    return [{ name: 'x', value: key + ':x', hidden: false, efforts: [] }]
  })
  assert.equal(result.codex.error, 'CLI not found')
  assert.equal(result.claude.models[0].value, 'claude:x')
  assert.equal(result.agy.models[0].value, 'agy:x')
})
test('maxEffortModel picks highest supported effort per harness and upgrades agy effort suffixes safely', () => {
  const catalog = {
    claude: {
      models: [
        { value: 'claude', name: 'Default', efforts: ['low', 'medium', 'high'], hidden: false },
        { value: 'claude:opus', name: 'Opus', efforts: ['low', 'medium', 'high', 'max'], hidden: false },
        { value: 'claude:haiku', name: 'Haiku', efforts: [], hidden: false },
      ],
    },
    codex: {
      models: [
        {
          value: 'codex:astra',
          name: 'Astra',
          efforts: ['low', 'high', 'ultra', 'persistent'],
          hidden: false,
        },
      ],
    },
    agy: {
      models: [
        { value: 'agy:gemini-4-neon-low', name: 'Neon Low', efforts: [], hidden: false },
        { value: 'agy:gemini-4-neon-high', name: 'Neon High', efforts: [], hidden: false },
        { value: 'agy:gemini-4-neon-xhigh', name: 'Neon XHigh', efforts: [], hidden: false },
      ],
    },
  }
  assert.equal(maxEffortModel('claude', catalog), 'claude::high')
  assert.equal(maxEffortModel('claude:opus:low', catalog), 'claude:opus:max')
  assert.equal(maxEffortModel('claude:haiku', catalog), 'claude:haiku')
  assert.equal(maxEffortModel('codex:astra:low', catalog), 'codex:astra:persistent')
  assert.equal(maxEffortModel('agy:gemini-4-neon-low', catalog), 'agy:gemini-4-neon-xhigh')
  // Offline fallback when catalog is absent
  assert.equal(maxEffortModel('claude:opus'), 'claude:opus:max')
  assert.equal(maxEffortModel('codex'), 'codex::xhigh')
  assert.equal(maxEffortModel('agy:gemini-4-neon-medium'), 'agy:gemini-4-neon-xhigh')
})
