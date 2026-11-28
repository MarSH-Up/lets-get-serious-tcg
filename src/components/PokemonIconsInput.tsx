import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { spriteUrl, normalizePokemonSlug, searchPokemonSlugs } from '@/lib/sprites'
import { POKEMON_SLUGS } from '@/data/pokemonIndex'

function SlotPreview({ slug }: { slug: string }) {
  const [failedSlug, setFailedSlug] = useState('')
  if (!slug) {
    return <span style={{ width: 26, height: 26, borderRadius: '50%', background: '#EFEBE3', flexShrink: 0 }} />
  }
  if (failedSlug === slug) {
    return (
      <span style={{ width: 26, height: 26, borderRadius: '50%', background: '#F4ECDB', color: '#C99A4A', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700, flexShrink: 0 }}>
        ?
      </span>
    )
  }
  return (
    <img
      key={slug}
      src={spriteUrl(slug)}
      alt=""
      width={26}
      height={26}
      style={{ imageRendering: 'pixelated', flexShrink: 0 }}
      onError={() => setFailedSlug(slug)}
    />
  )
}

// Up to two Pokémon that visually identify a deck or archetype
// (e.g. Dragapult + Dusknoir). Autocompletes against the full Pokémon
// index (all species and forms) with a live sprite preview; free typing
// still works for slugs the index doesn't know.
export function PokemonIconsInput({ value, onChange }: { value: string[]; onChange: (icons: string[]) => void }) {
  const [raw, setRaw] = useState<[string, string]>([value[0] ?? '', value[1] ?? ''])
  const [openSlot, setOpenSlot] = useState<0 | 1 | null>(null)

  function commit(next: [string, string]) {
    setRaw(next)
    onChange(next.map(normalizePokemonSlug).filter(Boolean))
  }

  function setSlot(index: 0 | 1, text: string) {
    const next: [string, string] = [...raw]
    next[index] = text
    commit(next)
  }

  function pick(index: 0 | 1, slug: string) {
    const next: [string, string] = [...raw]
    next[index] = slug
    commit(next)
    setOpenSlot(null)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {([0, 1] as const).map(i => {
        const slug = normalizePokemonSlug(raw[i])
        const suggestions = openSlot === i && !POKEMON_SLUGS.includes(slug) ? searchPokemonSlugs(raw[i]) : []
        return (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <SlotPreview slug={slug} />
            <div style={{ position: 'relative', flex: 1 }}>
              <Input
                placeholder={i === 0 ? 'e.g. zoroark' : 'e.g. dusknoir (optional)'}
                value={raw[i]}
                onChange={(e) => { setSlot(i, e.target.value); setOpenSlot(i) }}
                onFocus={() => setOpenSlot(i)}
                onBlur={() => setTimeout(() => setOpenSlot(prev => (prev === i ? null : prev)), 150)}
                className="py-2 text-sm"
              />
              {suggestions.length > 0 && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 30, marginTop: 4, background: '#FFFFFF', border: '1px solid rgba(20,18,14,0.08)', borderRadius: 8, boxShadow: '0 4px 12px rgba(20,18,14,0.08)', overflow: 'hidden' }}>
                  {suggestions.map(s => (
                    <button
                      key={s}
                      type="button"
                      style={{ width: '100%', textAlign: 'left', padding: '7px 10px', fontSize: 13, color: '#1A1814', background: 'transparent', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8 }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(i, s)}
                    >
                      <img src={spriteUrl(s)} alt="" width={22} height={22} loading="lazy" style={{ imageRendering: 'pixelated' }} onError={(e) => { e.currentTarget.style.visibility = 'hidden' }} />
                      <span>{s}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
