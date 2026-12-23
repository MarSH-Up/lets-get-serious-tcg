import { describe, expect, it } from 'vitest'
import { smallArtifact } from './__fixtures__/artifact.ts'
import {
  CardKnowledgeFormatError,
  parseCardKnowledge,
  parseCardKnowledgeText,
} from './schema.ts'

describe('parseCardKnowledge', () => {
  it('fixture artifact parses', () => {
    expect(parseCardKnowledge(smallArtifact)).toEqual(smallArtifact)
  })

  it('wrong format or schema version throws CardKnowledgeFormatError', () => {
    expect(() => parseCardKnowledge({ ...smallArtifact, format: 'other' })).toThrow(
      CardKnowledgeFormatError,
    )
    expect(() => parseCardKnowledge({ ...smallArtifact, format: 'other' })).toThrow(/format/)
    expect(() => parseCardKnowledge({ ...smallArtifact, schemaVersion: 2 })).toThrow(
      CardKnowledgeFormatError,
    )
    expect(() => parseCardKnowledge({ ...smallArtifact, schemaVersion: 2 })).toThrow(
      /schemaVersion/,
    )
  })

  it('invalid record is rejected with its key in the message', () => {
    const bad = {
      ...smallArtifact,
      cards: smallArtifact.cards.map((card) =>
        card.key === 'TST|2' ? { ...card, hp: 'lots' } : card,
      ),
    }
    expect(() => parseCardKnowledge(bad)).toThrow(CardKnowledgeFormatError)
    expect(() => parseCardKnowledge(bad)).toThrow(/TST\|2/)
  })

  it('rejects unknown keys', () => {
    expect(() => parseCardKnowledge({ ...smallArtifact, extra: 1 })).toThrow(
      CardKnowledgeFormatError,
    )
  })
})

describe('parseCardKnowledgeText', () => {
  it('parses JSON text and rejects non-JSON with CardKnowledgeFormatError', () => {
    expect(parseCardKnowledgeText(JSON.stringify(smallArtifact))).toEqual(smallArtifact)
    expect(() => parseCardKnowledgeText('not json {')).toThrow(CardKnowledgeFormatError)
  })
})
