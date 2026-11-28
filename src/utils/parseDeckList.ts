export interface ParsedCard {
  quantity: number
  name: string
  setCode: string
  cardNumber: string
}

// Parses PTCG Live / Limitless TCG deck list format:
// "4 N's Zorua JTG 97"  →  { quantity: 4, name: "N's Zorua", setCode: "JTG", cardNumber: "97" }
export function parseDeckList(text: string): ParsedCard[] {
  const cards: ParsedCard[] = []

  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue

    // Skip section headers: "Pokémon: 17", "Trainer: 35", "Energy: 8", "Total cards: 60"
    if (/^(Pok[ée]mon|Trainer|Energy|Total\s*cards?)\s*:/i.test(line)) continue

    const parts = line.split(/\s+/)
    if (parts.length < 4) continue

    const quantity = parseInt(parts[0], 10)
    if (isNaN(quantity) || quantity < 1) continue

    const cardNumber = parts[parts.length - 1]
    const setCode = parts[parts.length - 2]
    const name = parts.slice(1, parts.length - 2).join(' ')

    // setCode: 2–6 alphanumeric chars starting with a letter (JTG, PAL, SV1, SWSH1…)
    if (!/^[A-Z][A-Z0-9]{1,5}$/.test(setCode)) continue
    // cardNumber: plain digits ("185"), digits+letter ("185a"), or 2-letter gallery prefix ("TG01", "GG60")
    if (!/^(\d+[a-zA-Z]?|[A-Z]{2}\d+)$/.test(cardNumber)) continue
    if (!name) continue

    cards.push({ quantity, name, setCode, cardNumber })
  }

  return cards
}
