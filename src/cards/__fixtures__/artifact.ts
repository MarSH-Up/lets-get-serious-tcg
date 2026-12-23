import type { CardKnowledgeArtifact, CardRecord } from '../types.ts'

const RETRIEVED_AT = '2026-11-29T10:00:00.000Z'

function card(overrides: Partial<CardRecord> & Pick<CardRecord, 'setCode' | 'number' | 'name' | 'rulesId' | 'sourceId' | 'sourceSetId'>): CardRecord {
  return {
    key: `${overrides.setCode}|${overrides.number}`,
    supertype: 'Pokemon',
    subtypes: ['Basic'],
    stage: 'Basic',
    evolvesFrom: null,
    hp: 60,
    types: ['Colorless'],
    attacks: [],
    abilities: [],
    rulesText: null,
    weaknesses: [],
    resistances: [],
    retreatCost: 1,
    regulationMark: 'H',
    legality: { standard: 'legal', expanded: 'legal' },
    rarity: 'Common',
    gaps: [],
    source: 'tcgdex',
    sourceUpdatedAt: null,
    retrievedAt: RETRIEVED_AT,
    ...overrides,
  }
}

const tapAttack = { name: 'Tap', cost: ['Colorless'], damage: '10', text: null }
const slamAttack = { name: 'Slam', cost: ['Colorless', 'Colorless'], damage: '30', text: null }

export const smallArtifact: CardKnowledgeArtifact = {
  format: 'lgs-card-knowledge',
  schemaVersion: 1,
  dataVersion: 'tcgdex-0123456789abcdef',
  generatedAt: RETRIEVED_AT,
  source: {
    id: 'tcgdex',
    name: 'TCGdex',
    url: 'https://tcgdex.dev',
    apiBase: 'https://api.tcgdex.net/v2/en',
    dataRepository: 'https://github.com/tcgdex/cards-database',
    license: 'MIT',
    licenseNotice: 'Fictional fixture data for tests. Real data is MIT licensed by TCGdex.',
    disclaimer: 'Fixture only. Not affiliated with any card publisher.',
  },
  scope: { source: 'tcgdex', series: ['sv'], excludedSets: [] },
  sets: [
    { code: 'TST', sourceId: 'tst', name: 'Test Set', series: 'Test Series', releaseDate: '2026-01-10', total: 3 },
    { code: 'TSU', sourceId: 'tsu', name: 'Test Set Two', series: 'Test Series', releaseDate: '2026-05-01', total: 3 },
    { code: 'TCC', sourceId: 'tcc', name: 'Collision Set A', series: 'Test Series', releaseDate: '2025-12-01', total: 1 },
    { code: 'TCC', sourceId: 'tcc-c', name: 'Collision Set B', series: 'Test Series', releaseDate: '2025-12-01', total: 1 },
  ],
  cards: [
    card({
      setCode: 'TST', number: '1', name: 'Testmon', rulesId: 'r-testmon-a', sourceId: 'tst-1', sourceSetId: 'tst',
      attacks: [tapAttack],
    }),
    card({
      setCode: 'TSU', number: '7', name: 'Testmon', rulesId: 'r-testmon-a', sourceId: 'tsu-007', sourceSetId: 'tsu',
      attacks: [tapAttack],
    }),
    card({
      setCode: 'TSU', number: '8', name: 'Testmon', rulesId: 'r-testmon-b', sourceId: 'tsu-008', sourceSetId: 'tsu',
      attacks: [slamAttack],
    }),
    card({
      setCode: 'TST', number: '2', name: 'Probe Ball', rulesId: 'r-ball', sourceId: 'tst-2', sourceSetId: 'tst',
      supertype: 'Trainer', subtypes: ['Item'], stage: null, hp: null, types: [], retreatCost: null,
      rulesText: 'Search your deck for a Basic Pokemon and put it into your hand.',
    }),
    card({
      setCode: 'TST', number: '3', name: 'Basic Probe Energy', rulesId: 'r-energy', sourceId: 'tst-3', sourceSetId: 'tst',
      supertype: 'Energy', subtypes: ['Basic'], stage: null, hp: null, types: ['Normal'], retreatCost: null,
      regulationMark: null, rarity: 'Common',
    }),
    card({
      setCode: 'TSU', number: '9', name: 'Gapmon', rulesId: 'r-gapmon', sourceId: 'tsu-009', sourceSetId: 'tsu',
      regulationMark: null, legality: { standard: 'unknown', expanded: 'legal' }, gaps: ['regulationMark', 'legality'],
    }),
    card({
      setCode: 'TCC', number: '1', name: 'Alphamon', rulesId: 'r-alphamon', sourceId: 'tcc-001', sourceSetId: 'tcc',
    }),
    card({
      setCode: 'TCC', number: '1', name: 'Betamon', rulesId: 'r-betamon', sourceId: 'tcc-c-001', sourceSetId: 'tcc-c',
    }),
  ],
  limitations: [
    { kind: 'key_collision', key: 'TCC|1', sourceIds: ['tcc-001', 'tcc-c-001'] },
    { kind: 'source_failure', sourceId: 'tsu-010', key: 'TSU|10', reason: 'not_found' },
    { kind: 'field_not_in_source', field: 'ruleBoxText', note: 'Rule-box text is not provided by the source.' },
  ],
}
