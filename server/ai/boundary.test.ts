import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { FUNCTION_MAX_DURATION_MS } from './reviewHandler.ts'

/** Static checks on the source tree: what may import what, and where secrets may be named. */

const ROOT = path.resolve(import.meta.dirname, '../..')
const SOURCE = /\.(ts|tsx)$/

function walk(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) return entry === 'node_modules' ? [] : walk(full)
    return SOURCE.test(entry) ? [full] : []
  })
}

const SPECIFIER = /(?:\bimport|\bexport)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\bimport\s+['"]([^'"]+)['"]/g

function specifiers(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  return [...text.matchAll(SPECIFIER)].map((m) => m[1] ?? m[2] ?? m[3])
}

/** Absolute path of a relative or '@/' specifier (without extension resolution), or null for a package. */
function target(file: string, spec: string): string | null {
  if (spec.startsWith('@/')) return path.join(ROOT, 'src', spec.slice(2))
  if (spec.startsWith('.')) return path.resolve(path.dirname(file), spec)
  return null
}

function resolveFile(base: string): string | null {
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  return null
}

function closure(entries: string[]): Set<string> {
  const seen = new Set<string>()
  const queue = [...entries]
  while (queue.length > 0) {
    const file = queue.pop() as string
    if (seen.has(file)) continue
    seen.add(file)
    for (const spec of specifiers(file)) {
      const base = target(file, spec)
      const resolved = base === null ? null : resolveFile(base)
      if (resolved !== null) queue.push(resolved)
    }
  }
  return seen
}

const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join('/')

describe('AI review boundaries', () => {
  it('no file under src/ imports from server/ or api/', () => {
    const offenders = walk(path.join(ROOT, 'src')).flatMap((file) =>
      specifiers(file)
        .map((spec) => target(file, spec))
        .filter((t): t is string => t !== null && /^(server|api)(\/|$)/.test(rel(t)))
        .map((t) => `${rel(file)} -> ${rel(t)}`),
    )
    expect(offenders).toEqual([])
  })

  it('no file under shared/ imports from src/, server/ or api/', () => {
    const offenders = walk(path.join(ROOT, 'shared')).flatMap((file) =>
      specifiers(file)
        .map((spec) => target(file, spec))
        .filter((t): t is string => t !== null && !rel(t).startsWith('shared/'))
        .map((t) => `${rel(file)} -> ${rel(t)}`),
    )
    expect(walk(path.join(ROOT, 'shared')).length).toBeGreaterThan(0)
    expect(offenders).toEqual([])
  })

  it('no file under src/ or shared/ mentions OPENAI_API_KEY or process.env', () => {
    const files = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'shared'))]
    const offenders = files.filter((file) => /OPENAI_API_KEY|process\.env/.test(readFileSync(file, 'utf8'))).map(rel)
    expect(offenders).toEqual([])
  })

  it('api/ai/*.ts and server/ai/compose.ts do not import testing/ or server/dev', () => {
    const entries = [...walk(path.join(ROOT, 'api')), path.join(ROOT, 'server/ai/compose.ts')]
    const reached = [...closure(entries)].map(rel)
    expect(reached).toContain('server/ai/reviewHandler.ts')
    expect(reached.filter((file) => file.startsWith('server/ai/testing/') || file.startsWith('server/dev/'))).toEqual([])
  })

  it('api/ contains exactly review.ts and status.ts', () => {
    const files = walk(path.join(ROOT, 'api')).map(rel).sort()
    expect(files).toEqual(['api/ai/review.ts', 'api/ai/status.ts'])
    const all = readdirSync(path.join(ROOT, 'api'), { recursive: true }).map(String).sort()
    expect(all).toEqual(['ai', 'ai/review.ts', 'ai/status.ts'].map((p) => p.split('/').join(path.sep)))
  })

  it('no VITE_ variable name contains OPENAI, AI_ or KEY', () => {
    const names = readFileSync(path.join(ROOT, '.env.example'), 'utf8')
      .split('\n')
      .map((line) => /^\s*(VITE_[A-Z0-9_]*)\s*=/.exec(line)?.[1])
      .filter((name): name is string => name !== undefined)
    expect(names.length).toBeGreaterThan(0)
    expect(names.filter((name) => /OPENAI|AI_|KEY/.test(name.slice('VITE_'.length)))).toEqual([])
  })

  it('vercel.json: functions carry the card artifact, maxDuration matches the handler budget, unknown /api paths are not the SPA', () => {
    const config = JSON.parse(readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')) as {
      functions: Record<string, { includeFiles: string; maxDuration: number }>
      rewrites: { source: string; destination: string }[]
    }
    expect(config.functions['api/**/*.ts']).toEqual({ includeFiles: 'public/cards/**', maxDuration: FUNCTION_MAX_DURATION_MS / 1000 })
    expect(config.rewrites[0].source).toBe('/api/limitless/:path*')
    const spa = config.rewrites.find((r) => r.destination === '/index.html')
    expect(spa?.source).toBe('/((?!api/).*)')
    const spaRe = new RegExp(`^${(spa?.source ?? '').replace(/^\//, '/')}$`)
    expect(spaRe.test('/history')).toBe(true)
    expect(spaRe.test('/api/ai/unknown')).toBe(false)
  })
})
