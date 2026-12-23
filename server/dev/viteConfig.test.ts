import type { ConfigEnv, PluginOption, UserConfig } from 'vite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import config from '../../vite.config.ts'

/** vite.config.ts registers the AI dev mock only for `vite` (serve) with AI_DEV_MOCK=true. */

async function pluginNames(env: ConfigEnv): Promise<string[]> {
  if (typeof config !== 'function') throw new Error('vite.config.ts must export the function form')
  const resolved: UserConfig = await config(env)
  const flat = (resolved.plugins ?? []).flat(Infinity as 1) as PluginOption[]
  return flat.map(plugin => (plugin && typeof plugin === 'object' && 'name' in plugin ? plugin.name : '')).filter(Boolean)
}

const SERVE: ConfigEnv = { command: 'serve', mode: 'development' }
const BUILD: ConfigEnv = { command: 'build', mode: 'production' }

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('vite.config.ts and the AI dev mock', () => {
  it('registers the dev mock on serve with AI_DEV_MOCK=true', async () => {
    vi.stubEnv('AI_DEV_MOCK', 'true')
    expect(await pluginNames(SERVE)).toContain('lgs-ai-dev-mock')
  })

  it('leaves the plugins unchanged without the flag, with another value, and on build', async () => {
    vi.stubEnv('AI_DEV_MOCK', '')
    const plain = await pluginNames(SERVE)
    expect(plain).not.toContain('lgs-ai-dev-mock')
    vi.stubEnv('AI_DEV_MOCK', '1')
    expect(await pluginNames(SERVE)).toEqual(plain)
    vi.stubEnv('AI_DEV_MOCK', 'true')
    expect(await pluginNames(BUILD)).not.toContain('lgs-ai-dev-mock')
  })
})
