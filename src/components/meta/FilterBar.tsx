import type { JSX } from 'react'
import { Button } from '@/components/ui/button'
import type { MetaFilters } from '@/meta/filters'
import { DateChips, MinPlayerChips, SourceChips } from './FilterSheet'

/** Desktop: the most used filters inline; every other filter lives in the same sheet as on a phone. */
export function FilterBar(props: {
  filters: MetaFilters
  onChange: (patch: Partial<MetaFilters>) => void
  onReset: () => void
  window: { from: string; to: string }
  onOpenSheet: () => void
}): JSX.Element {
  const { filters, onChange, onReset, window, onOpenSheet } = props
  return (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
      <SourceChips filters={filters} onChange={onChange} />
      <DateChips filters={filters} onChange={onChange} window={window} />
      <MinPlayerChips filters={filters} onChange={onChange} />
      <div className="flex gap-2">
        <Button variant="outline" className="min-h-10" onClick={onOpenSheet}>
          All filters
        </Button>
        <Button variant="ghost" className="min-h-10" onClick={onReset}>
          Reset
        </Button>
      </div>
    </div>
  )
}
