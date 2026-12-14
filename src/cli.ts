#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { openSync, closeSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { target } from './harness.ts'
import { catalogs, readCachedCatalog, writeCachedCatalog } from './models.ts'
import { deletePreset, loadPresets, savePreset, selectPreset } from './presets.ts'
import { Store, drain, canRun, publishing, dataDir } from './runner.ts'
import { setTimeout as sleep } from 'node:timers/promises'
import { project, diff, git } from './project.ts'
import type { Profile } from './graph.ts'

process.umask(0o077)
const [cmd, dir, body] = process.argv.slice(2)
const print = (s: unknown) => console.log(JSON.stringify(s))
try {
  if (cmd === 'models') {
    const data = await catalogs()
    try {
      writeCachedCatalog(dataDir(), data)
    } catch {}
    print(data)
  } else if (cmd === 'presets') {
    print(loadPresets(dataDir()))
  } else if (cmd === 'save-preset') {
    const input = body ? JSON.parse(body) : dir ? JSON.parse(dir) : {}
    print(savePreset(dataDir(), z.string().parse(input.name), input.settings ?? {}))
  } else if (cmd === 'delete-preset') {
    const input = body ? JSON.parse(body) : dir ? JSON.parse(dir) : {}
    print(deletePreset(dataDir(), z.string().parse(input.name)))
  } else if (cmd === 'select-preset') {
    const input = body ? JSON.parse(body) : dir ? JSON.parse(dir) : {}
    print(selectPreset(dataDir(), z.string().parse(input.name)))
  } else if (!dir) {
    console.log(
      'langherdr inspect|status|start|action|drain|diff|models|presets|save-preset|delete-preset /absolute/project [JSON]',
    )
  } else {
    const store = new Store(dir)
    const view = join(store.folder, 'view.json')
    const input = body ? JSON.parse(body) : {}
    if (cmd === 'inspect' || cmd === 'start') {
      const p = project(dir)
      if (cmd === 'inspect') print({ ...p, view, presets: loadPresets(dataDir()) })
      else
        await store.start({
          profile: z.string().parse(input.profile) as Profile,
          brief: 'Use the scope discussed in the Coordinator terminal.',
          base: input.base,
          settings: input.settings,
          dest: target.parse(input.dest),
        })
    } else if (cmd === 'status') print(store.read() ?? null)
    else if (cmd === 'diff') {
      const run = store.read()
      if (!run) throw Error('No run')
      const p = run.publication
      if (p) {
        const args = ['diff', '--no-ext-diff', '--no-textconv', p.base, p.sha, '--']
        const patch =
          git(store.root, [...args, '.', ':(exclude)AGENT_WORKFLOW']) +
          git(store.root, [...args, 'AGENT_WORKFLOW'])
        print({
          status:
            p.files.join('\n') +
            (patch.length > 80000
              ? '\nPartial preview. Inspect the full diff with git diff ' + p.base + ' ' + p.sha
              : ''),
          patch: patch.slice(0, 80000),
        })
      } else
        print({
          patch: diff(store.root, run.base).slice(0, 80000),
          status: git(store.root, [
            'status',
            '--short',
            '--untracked-files=all',
            '--',
            '.',
            ':(exclude)AGENT_WORKFLOW',
          ]).slice(0, 12000),
        })
    } else if (cmd === 'action') {
      await store.action(input.id, input.seq, input.kind, input.text, input.role)
    } else if (cmd === 'drain') {
      if (store.read()?.labs?.megaCook && !readCachedCatalog(dataDir())) {
        try {
          writeCachedCatalog(dataDir(), await catalogs())
        } catch {}
      }
      await drain(store)
    } else if (cmd === 'publish') {
      for (let n = 0; n < 125; n++) {
        if (!(await store.publish(input.id, input.sha))) break
        if (n === 124) {
          await store.update(async (run) => {
            if (!run || run.id !== input.id) throw Error('Expired publication')
            if (run.publication && run.publication.sha === input.sha && publishing(run)) {
              run.publication.notice = 'Polling paused. Resume to check GitHub again.'
            }
            return { run, result: undefined, stream: true }
          })
        } else if (store.read()?.publication?.notice) await sleep(15000)
      }
    } else throw Error('Unknown command')
    if (cmd === 'start' || cmd === 'action') {
      const state = store.read()!
      if (canRun(state) || publishing(state)) {
        const fd = openSync(join(store.folder, 'runner.log'), 'a', 0o600)
        const child = spawn(
          process.execPath,
          [
            fileURLToPath(import.meta.url),
            publishing(state) ? 'publish' : 'drain',
            store.root,
            JSON.stringify({ id: state.id, sha: state.publication?.sha }),
          ],
          {
            cwd: store.folder,
            detached: true,
            stdio: ['ignore', fd, fd],
          },
        )
        closeSync(fd)
        child.unref()
      }
      print({ view })
    }
  }
} catch (e) {
  console.error((e as Error).message.slice(0, 650))
  process.exitCode = 1
}
