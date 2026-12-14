import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { selection } from './harness.ts'
import { atomic } from './project.ts'

export const presetRoles = ['Coordinator', 'Buddy', 'Advisor', 'Workers'] as const
export type PresetRole = (typeof presetRoles)[number]
export type Preset = { name: string; settings: Partial<Record<PresetRole, string>> }
export type PresetStore = { active?: string; presets: Preset[] }

const presetSchema = z.object({
  name: z.string().trim().min(1).max(60),
  settings: z.record(z.string(), z.string()),
})
const storeSchema = z.object({
  active: z.string().optional(),
  presets: z.array(presetSchema),
})

function validateModel(value: string) {
  const [harness, model = '', effort = '', ...rest] = value.split(':')
  if (rest.length) throw Error('Expected harness:model:effort')
  selection.parse({ harness, model, effort })
}

function fileFor(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return join(dir, 'presets.json')
}

export function loadPresets(dir: string): PresetStore {
  const file = join(dir, 'presets.json')
  if (!existsSync(file)) return { presets: [] }
  try {
    const parsed = storeSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
    const presets: Preset[] = []
    for (const item of parsed.presets) {
      const clean: Partial<Record<PresetRole, string>> = {}
      for (const role of presetRoles) {
        const value = item.settings[role]
        if (!value) continue
        try {
          validateModel(value)
          clean[role] = value
        } catch {}
      }
      if (Object.keys(clean).length) presets.push({ name: item.name, settings: clean })
    }
    const active = parsed.active && presets.some((p) => p.name === parsed.active) ? parsed.active : undefined
    return { active, presets }
  } catch {
    return { presets: [] }
  }
}

export function savePreset(dir: string, rawName: string, rawSettings: Record<string, string>): PresetStore {
  const name = rawName.trim()
  if (!name || name.length > 60) throw Error('Enter a preset name (1–60 characters).')
  if (name.toLowerCase() === 'default') throw Error('Choose a name other than Default.')
  const settings: Partial<Record<PresetRole, string>> = {}
  for (const [role, value] of Object.entries(rawSettings)) {
    if (!presetRoles.includes(role as PresetRole)) continue
    if (!value?.trim()) continue
    validateModel(value.trim())
    settings[role as PresetRole] = value.trim()
  }
  if (!Object.keys(settings).length) throw Error('Select at least one role model before saving.')
  const current = loadPresets(dir)
  const next = current.presets.filter((p) => p.name !== name)
  next.push({ name, settings })
  next.sort((a, b) => a.name.localeCompare(b.name))
  const store: PresetStore = { active: name, presets: next }
  atomic(fileFor(dir), JSON.stringify(store, null, 2) + '\n')
  return store
}

export function deletePreset(dir: string, name: string): PresetStore {
  const current = loadPresets(dir)
  const next = current.presets.filter((p) => p.name !== name)
  const store: PresetStore = {
    active: current.active === name ? undefined : current.active,
    presets: next,
  }
  atomic(fileFor(dir), JSON.stringify(store, null, 2) + '\n')
  return store
}

export function selectPreset(dir: string, name: string): PresetStore {
  const current = loadPresets(dir)
  const active = current.presets.some((p) => p.name === name) ? name : undefined
  const store: PresetStore = { active, presets: current.presets }
  atomic(fileFor(dir), JSON.stringify(store, null, 2) + '\n')
  return store
}
