import type { CardKey } from './types.ts'

export function normalizeSetCode(code: string): string {
  return code.trim().toUpperCase()
}

export function normalizeCardNumber(n: string): string {
  const trimmed = n.trim()
  if (/^\d+$/.test(trimmed)) return trimmed.replace(/^0+(?=\d)/, '')
  return trimmed.toUpperCase()
}

export function cardKey(setCode: string, number: string): CardKey {
  return `${normalizeSetCode(setCode)}|${normalizeCardNumber(number)}`
}

export function normalizeCardName(name: string): string {
  const folded = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[’‘ʼ]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
  if (folded.startsWith('basic ') && folded.endsWith(' energy')) return folded.slice(6)
  return folded
}
