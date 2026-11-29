import { cardKey, normalizeCardName, normalizeSetCode } from './keys.ts'
import type {
  CardGap,
  CardIndex,
  CardKey,
  CardKnowledgeArtifact,
  CardKnowledgeSummary,
  CardRecord,
  CardSet,
  CardVariant,
  KeyLookup,
  NameLookup,
} from './types.ts'

interface IndexData {
  byKey: Map<CardKey, CardRecord[]>
  setsByCode: Map<string, CardSet[]>
  byName: Map<string, CardRecord[]>
  failedKeys: Set<CardKey>
}

const GAP_ORDER: CardGap[] = ['regulationMark', 'legality', 'text', 'hp', 'retreat']

const keyCollator = new Intl.Collator('en', { numeric: true })

function compareKeys(a: CardKey, b: CardKey): number {
  return keyCollator.compare(a, b)
}

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

const dataByIndex = new WeakMap<CardIndex, IndexData>()

function dataOf(index: CardIndex): IndexData {
  const data = dataByIndex.get(index)
  if (!data) throw new Error('Card index was not created with createCardIndex')
  return data
}

export function createCardIndex(artifact: CardKnowledgeArtifact): CardIndex {
  const byKey = new Map<CardKey, CardRecord[]>()
  const byName = new Map<string, CardRecord[]>()
  const setsByCode = new Map<string, CardSet[]>()
  const failedKeys = new Set<CardKey>()

  for (const card of artifact.cards) {
    pushTo(byKey, card.key, card)
    pushTo(byName, normalizeCardName(card.name), card)
  }
  for (const set of artifact.sets) pushTo(setsByCode, normalizeSetCode(set.code), set)
  for (const limitation of artifact.limitations) {
    if (limitation.kind === 'source_failure' && limitation.key !== null) failedKeys.add(limitation.key)
  }

  const index: CardIndex = { artifact }
  dataByIndex.set(index, { byKey, setsByCode, byName, failedKeys })
  return index
}

function findSet(data: IndexData, card: CardRecord): CardSet | null {
  const sets = data.setsByCode.get(normalizeSetCode(card.setCode)) ?? []
  return sets.find((s) => s.sourceId === card.sourceSetId) ?? sets[0] ?? null
}

export function lookupByKey(index: CardIndex, setCode: string, number: string): KeyLookup {
  const data = dataOf(index)
  const key = cardKey(setCode, number)
  const sets = data.setsByCode.get(normalizeSetCode(setCode))
  if (!sets) return { status: 'unknown_set', key, setCode: normalizeSetCode(setCode) }

  const records = data.byKey.get(key)
  if (!records) return { status: 'unknown_card', key, sets, sourceFailure: data.failedKeys.has(key) }
  if (records.length > 1) return { status: 'collision', key, candidates: records }

  const card = records[0]
  const set = findSet(data, card)
  if (!set) return { status: 'unknown_set', key, setCode: normalizeSetCode(setCode) }
  return { status: 'found', key, card, set, reprintKeys: reprintsFrom(data, card).filter((c) => c.key !== key).map((c) => c.key) }
}

function reprintsFrom(data: IndexData, card: CardRecord): CardRecord[] {
  const sameName = data.byName.get(normalizeCardName(card.name)) ?? []
  return sameName.filter((c) => c.rulesId === card.rulesId).sort((a, b) => compareKeys(a.key, b.key))
}

export function reprintsOf(index: CardIndex, key: CardKey): CardRecord[] {
  const data = dataOf(index)
  const records = data.byKey.get(key)
  if (!records || records.length !== 1) return []
  return reprintsFrom(data, records[0])
}

export function lookupByName(index: CardIndex, name: string): NameLookup {
  const data = dataOf(index)
  const normalizedName = normalizeCardName(name)
  const records = data.byName.get(normalizedName) ?? []

  const byRules = new Map<string, CardRecord[]>()
  for (const record of records) pushTo(byRules, record.rulesId, record)

  const variants: CardVariant[] = [...byRules.entries()].map(([rulesId, group]) => {
    const sorted = [...group].sort((a, b) => compareKeys(a.key, b.key))
    return {
      rulesId,
      representative: sorted[0],
      printKeys: [...new Set(sorted.map((c) => c.key))],
    }
  })
  variants.sort((a, b) => compareKeys(a.printKeys[0], b.printKeys[0]))

  const status = variants.length === 0 ? 'not_found' : variants.length === 1 ? 'unique' : 'ambiguous'
  return { query: name, normalizedName, status, ambiguous: status === 'ambiguous', variants }
}

export function artifactSummary(index: CardIndex): CardKnowledgeSummary {
  const data = dataOf(index)
  const { artifact } = index

  let newestSet: CardSet | null = null
  for (const set of artifact.sets) {
    if (!newestSet || set.releaseDate > newestSet.releaseDate) newestSet = set
  }

  const bySet = new Map<string, { setName: string; records: number; gaps: Set<CardGap> }>()
  let recordsWithGaps = 0
  for (const card of artifact.cards) {
    if (card.gaps.length === 0) continue
    recordsWithGaps += 1
    const setCode = normalizeSetCode(card.setCode)
    const entry = bySet.get(setCode) ?? { setName: findSet(data, card)?.name ?? setCode, records: 0, gaps: new Set<CardGap>() }
    entry.records += 1
    for (const gap of card.gaps) entry.gaps.add(gap)
    bySet.set(setCode, entry)
  }

  const gapsBySet = [...bySet.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([setCode, entry]) => ({
      setCode,
      setName: entry.setName,
      records: entry.records,
      gaps: GAP_ORDER.filter((gap) => entry.gaps.has(gap)),
    }))

  return {
    dataVersion: artifact.dataVersion,
    generatedAt: artifact.generatedAt,
    license: artifact.source.license,
    sourceName: artifact.source.name,
    cards: artifact.cards.length,
    sets: artifact.sets.length,
    newestSet,
    recordsWithGaps,
    gapsBySet,
    limitations: artifact.limitations,
  }
}
