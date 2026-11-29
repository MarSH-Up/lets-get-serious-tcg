import type { ArtifactLimitation, CardLimitation } from './types.ts'

const MAX_TEXT = 60

// Free text (decklist names, keys, set codes) is untrusted: keep it on one line,
// without links, dashes, quotes or sentence-ending punctuation, and short.
function safe(value: string): string {
  const cleaned = value
    .replace(/\s+/g, ' ')
    .replace(/(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S*/gi, '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/"/g, "'")
    .replace(/[.!?]+(?=\s|$)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TEXT)
    .trim()
  return cleaned === '' ? '(blank)' : cleaned
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export function describeLimitation(l: CardLimitation | ArtifactLimitation): string {
  switch (l.kind) {
    case 'unknown_set':
      return `Set ${safe(l.setCode)} is not in the card data (${plural(l.lines, 'line')}). It may be newer than the data.`
    case 'unknown_card':
      return l.sourceFailure
        ? `Card ${safe(l.key)} could not be fetched from the card source, so its text is unknown.`
        : `Card ${safe(l.key)} is not in the card data, so its text is unknown.`
    case 'key_collision':
      return `Key ${safe(l.key)} matches ${plural(l.sourceIds.length, 'different card')} in the card data; the exact card is unknown.`
    case 'name_mismatch':
      return `Card ${safe(l.key)} is named "${safe(l.referenced)}" in the list but "${safe(l.found)}" in the card data; it is not treated as a match.`
    case 'incomplete_record':
      return `Card ${safe(l.key)} is missing ${l.gaps.join(', ')} in the card data.`
    case 'ambiguous_name':
      return `"${safe(l.name)}" matches ${l.variants} different card texts; the exact print is unknown.`
    case 'name_not_found':
      return `"${safe(l.name)}" is not in the card data.`
    case 'source_failure':
      return l.key === null
        ? `A card record could not be used (${sourceFailureReason(l.reason)}) and has no known key.`
        : `Card ${safe(l.key)} could not be used (${sourceFailureReason(l.reason)}).`
    case 'field_not_in_source':
      return `The card source does not provide ${fieldLabel(l.field)}.`
  }
}

function sourceFailureReason(reason: 'not_found' | 'invalid' | 'http_error' | 'no_set_code'): string {
  switch (reason) {
    case 'not_found':
      return 'not found at the source'
    case 'invalid':
      return 'invalid data from the source'
    case 'http_error':
      return 'the source returned an error'
    case 'no_set_code':
      return 'its set has no set code'
  }
}

function fieldLabel(field: 'ruleBoxText'): string {
  switch (field) {
    case 'ruleBoxText':
      return 'rule-box text'
  }
}
