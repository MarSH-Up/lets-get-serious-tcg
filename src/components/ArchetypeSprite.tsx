import { useState } from 'react'
import { spriteUrl } from '@/lib/sprites'

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0].toUpperCase())
    .join('')
}

// Shows up to two Pokémon sprites for an archetype. Falls back to the
// archetype's initials when there are no icons or the CDN is unreachable
// (offline tournament halls).
export function ArchetypeSprite({ icons, name, size = 24 }: { icons: string[]; name: string; size?: number }) {
  const [failed, setFailed] = useState<Set<string>>(new Set())

  const visible = icons.filter(i => !failed.has(i)).slice(0, 2)

  if (visible.length === 0) {
    return (
      <span
        aria-hidden
        style={{
          width: size,
          height: size,
          borderRadius: '50%',
          background: '#EFEBE3',
          border: '1px solid rgba(20,18,14,0.08)',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: "'JetBrains Mono', monospace",
          fontSize: Math.max(9, Math.round(size * 0.38)),
          fontWeight: 700,
          color: '#5A554C',
          flexShrink: 0,
        }}
      >
        {initials(name)}
      </span>
    )
  }

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
      {visible.map((slug, i) => (
        <img
          key={slug}
          src={spriteUrl(slug)}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          style={{ marginLeft: i > 0 ? -size * 0.3 : 0, imageRendering: 'pixelated' }}
          onError={() => setFailed(prev => new Set(prev).add(slug))}
        />
      ))}
    </span>
  )
}
