import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CARD_KNOWLEDGE_FILE } from '../../src/cards/index.ts'
import { loadCardSource } from './cardKnowledge.ts'

/**
 * The real M5a artifact on disk, as the review function reads it. Until the owner commits the first real build
 * (CARD_KNOWLEDGE.md) the file is absent and reviews run with dataVersion 'none'; once it is committed, the
 * function must report the artifact's own dataVersion. Reads only format, schemaVersion and dataVersion.
 */

const ROOT = path.resolve(import.meta.dirname, '../..')
const FILE = path.join(ROOT, CARD_KNOWLEDGE_FILE)

describe('the committed card knowledge artifact', () => {
  it('loadCardSource reports the dataVersion of the real file, or none while it is absent', async () => {
    const source = await loadCardSource({ cwd: ROOT })
    if (!existsSync(FILE)) {
      expect(source.dataVersion).toBe('none')
      return
    }
    const { format, schemaVersion, dataVersion } = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, unknown>
    expect(format).toBe('lgs-card-knowledge')
    expect(schemaVersion).toBe(1)
    expect(dataVersion).toMatch(/^tcgdex-[0-9a-f]{16}$/)
    expect(source.dataVersion).toBe(dataVersion)
  })
})
