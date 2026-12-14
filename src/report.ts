// Local stdio MCP server. Each requested turn accepts one typed result only.
// No workflow actions, file access tools, network listener or screen scraping.
import { createInterface } from 'node:readline'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { schemas, submitSchema, turnSchemas } from './graph.ts'

const dir = process.argv[2]
const multi = existsSync(join(dir, 'multi'))
const initialStage = readFileSync(join(dir, 'stage'), 'utf8') as keyof typeof schemas
const tool = {
  name: 'submit',
  description: multi
    ? 'Hand the requested final result back to LangHerdr for the active turn. Match the fields required by the current LangHerdr request.'
    : 'Hand the requested final result back to LangHerdr. Call once, only when the requested task is finished.',
  inputSchema: z.toJSONSchema(multi ? submitSchema : schemas[initialStage]),
}
for await (const line of createInterface({ input: process.stdin })) {
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    continue
  }
  const { id, method, params } = msg
  if (id == null) continue
  let result
  if (method === 'initialize')
    result = {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'langherdr', version: '1.0.0' },
    }
  else if (method === 'ping') result = {}
  else if (method === 'tools/list') result = { tools: [tool] }
  else if (method === 'tools/call' && params.name === 'submit') {
    try {
      const turnFile = join(dir, 'turn.json')
      if (multi || existsSync(turnFile)) {
        if (!existsSync(turnFile))
          throw Error('Discuss scope first. Wait for the owner to request a plan in LangHerdr.')
        const turn = JSON.parse(readFileSync(turnFile, 'utf8')) as {
          id: string
          stage: keyof typeof turnSchemas
        }
        const activeSchema = turnSchemas[turn.stage]
        if (!turn.id || !activeSchema) throw Error('Invalid active turn request.')
        const data = activeSchema.parse(params.arguments)
        writeFileSync(join(dir, 'result-' + turn.id + '.json'), JSON.stringify(data), {
          flag: 'wx',
          mode: 0o600,
        })
      } else {
        if (!existsSync(join(dir, 'requested')))
          throw Error('Discuss scope first. Wait for the owner to request a plan in LangHerdr.')
        const data = schemas[initialStage].parse(params.arguments)
        writeFileSync(join(dir, 'result.json'), JSON.stringify(data), { flag: 'wx', mode: 0o600 })
      }
      result = { content: [{ type: 'text', text: 'Received. Stop here.' }] }
    } catch (e) {
      result = { isError: true, content: [{ type: 'text', text: (e as Error).message.slice(0, 500) }] }
    }
  }
  console.log(
    JSON.stringify({
      jsonrpc: '2.0',
      id,
      ...(result ? { result } : { error: { code: -32601, message: 'Method not found' } }),
    }),
  )
}
