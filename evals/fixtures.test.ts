import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ACTOR_PATTERNS } from '../shared/ai/anonymize.ts'
import { AnnotationSchema } from './annotationSchema.ts'

const EVALS_DIR = __dirname
const FIXTURES_DIR = path.join(EVALS_DIR, 'fixtures')
const ROOT_DIR = path.dirname(EVALS_DIR)
const EM_DASH = String.fromCharCode(0x2014)
const PLAYER_NAME = /^player-\d{2}$/

function fixtureFolders(): string[] {
  return readdirSync(FIXTURES_DIR)
    .filter(name => statSync(path.join(FIXTURES_DIR, name)).isDirectory())
    .sort()
}

function readLog(folder: string): string {
  return readFileSync(path.join(FIXTURES_DIR, folder, 'log.txt'), 'utf8')
}

function readAnnotation(folder: string): unknown {
  return JSON.parse(readFileSync(path.join(FIXTURES_DIR, folder, 'annotation.json'), 'utf8'))
}

/** The acting player of a line: "X's Testmon" acting is X acting, as in shared/ai/anonymize.ts. */
function actorsOf(line: string): string[] {
  const actors: string[] = []
  for (const pattern of ACTOR_PATTERNS) {
    const match = pattern.exec(line)
    if (match === null) continue
    const captured = match[1]
    const at = captured.indexOf("'s ")
    actors.push((at === -1 ? captured : captured.slice(0, at)).trim())
  }
  return actors
}

function textFilesUnder(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (entry !== 'runs') found.push(...textFilesUnder(full))
    } else if (/\.(md|txt|json|ts)$/.test(entry)) {
      found.push(full)
    }
  }
  return found
}

describe('eval fixtures', () => {
  it('has at least two fixtures', () => {
    expect(fixtureFolders().length).toBeGreaterThanOrEqual(2)
  })

  it('every fixture folder has log.txt and a valid annotation.json', () => {
    for (const folder of fixtureFolders()) {
      expect(existsSync(path.join(FIXTURES_DIR, folder, 'log.txt')), `${folder}/log.txt`).toBe(true)
      expect(readLog(folder).trim().length, `${folder}/log.txt is empty`).toBeGreaterThan(0)
      const parsed = AnnotationSchema.safeParse(readAnnotation(folder))
      expect(parsed.success, `${folder}/annotation.json`).toBe(true)
    }
  })

  it('fixture ids are unique and match their folder', () => {
    const folders = fixtureFolders()
    const ids = folders.map(folder => AnnotationSchema.parse(readAnnotation(folder)).id)
    expect(ids).toEqual(folders)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('logs use only player-NN names', () => {
    for (const folder of fixtureFolders()) {
      const annotation = AnnotationSchema.parse(readAnnotation(folder))
      const seen = new Set<string>()
      for (const line of readLog(folder).split(/\r?\n/)) {
        for (const actor of actorsOf(line)) {
          expect(actor, `${folder}: "${line}"`).toMatch(PLAYER_NAME)
          seen.add(actor)
        }
      }
      expect(seen.size, `${folder} should show two players`).toBe(2)
      expect(seen.has(annotation.myUsername), `${folder} myUsername appears in the log`).toBe(true)
    }
  })

  it('annotator is human or agent_draft, and a draft is never labeled human', () => {
    for (const folder of fixtureFolders()) {
      const { annotator } = AnnotationSchema.parse(readAnnotation(folder))
      expect(['human', 'agent_draft'], folder).toContain(annotator)
    }
    const unknown = { ...(readAnnotation('game-001') as Record<string, unknown>), annotator: 'robot' }
    expect(AnnotationSchema.safeParse(unknown).success).toBe(false)
  })

  it('mustFind categories must be review categories', () => {
    const base = readAnnotation('game-001') as { expected: { mustFind: Record<string, unknown>[] } }
    const bad = { ...base, expected: { ...base.expected, mustFind: [{ turn: 3, category: 'luck', note: 'x' }] } }
    expect(AnnotationSchema.safeParse(bad).success).toBe(false)
  })

  it('annotations state checkable expectations', () => {
    for (const folder of fixtureFolders()) {
      const { expected } = AnnotationSchema.parse(readAnnotation(folder))
      expect(expected.mustFind.length + expected.mustNotClaim.length, folder).toBeGreaterThan(0)
    }
  })

  it('no fixture or eval doc contains an em dash', () => {
    const files = [...textFilesUnder(EVALS_DIR), path.join(ROOT_DIR, 'AI_REVIEW.md')]
    for (const file of files) {
      expect(readFileSync(file, 'utf8').includes(EM_DASH), path.relative(ROOT_DIR, file)).toBe(false)
    }
  })
})
