import { useId, useState, type JSX } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MIN_PLAYER_PRESETS, type DatePreset, type MetaFilters, type MetaSource } from '@/meta/filters'
import type { PhaseFilter } from '@/meta/types'
import type { CompetitivePeriod } from '@/types'
import { Chip, ChipGroup } from './Chip'
import { MetaSheet } from './MetaSheet'

type Patch = (patch: Partial<MetaFilters>) => void
type Setting = MetaFilters['settings'][number]
type Status = MetaFilters['statuses'][number]
type BestOf = MetaFilters['bestOf'][number]

const SOURCES: Array<[MetaSource, string]> = [['play', 'Play'], ['official', 'Official'], ['all', 'All']]
const DATES: Array<[Exclude<DatePreset, 'custom'>, string]> = [['7d', '7 days'], ['30d', '30 days'], ['90d', '90 days'], ['season', 'Current season']]
const SETTINGS: Array<[Setting, string]> = [['online', 'Online'], ['in_person', 'In person'], ['unknown', 'Unknown']]
const BEST_OF: Array<[BestOf, string]> = [['bo1', 'BO1'], ['bo3', 'BO3']]
const PHASES: Array<[PhaseFilter, string]> = [['all', 'All'], ['swiss', 'Swiss'], ['top_cut', 'Top cut']]
const STATUSES: Array<[Status, string]> = [['live', 'Live'], ['completed', 'Completed'], ['unknown', 'Unknown']]

const DAY = /^\d{4}-\d{2}-\d{2}$/

function toggle<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter(v => v !== value) : [...list, value]
}

export interface FilterOptions {
  window: { from: string; to: string }
  periods: CompetitivePeriod[]
  organizers: Array<{ id: string; name: string }>
  countries: string[]
}

export function SourceChips({ filters, onChange }: { filters: MetaFilters; onChange: Patch }) {
  return (
    <ChipGroup label="Source">
      {SOURCES.map(([value, label]) => (
        <Chip key={value} pressed={filters.source === value} onClick={() => onChange({ source: value })}>
          {label}
        </Chip>
      ))}
    </ChipGroup>
  )
}

export function MinPlayerChips({ filters, onChange, withCustom = false }: { filters: MetaFilters; onChange: Patch; withCustom?: boolean }) {
  const inputId = useId()
  const [custom, setCustom] = useState(false)
  const isPreset = (MIN_PLAYER_PRESETS as readonly number[]).includes(filters.minPlayers)
  const showCustom = withCustom && (custom || !isPreset)
  return (
    <div className="grid min-w-0 gap-2">
      <ChipGroup label="Minimum players">
        {MIN_PLAYER_PRESETS.map(n => (
          <Chip
            key={n}
            pressed={!showCustom && filters.minPlayers === n}
            onClick={() => {
              setCustom(false)
              onChange({ minPlayers: n })
            }}
          >
            {n}
          </Chip>
        ))}
        {withCustom && (
          <Chip pressed={showCustom} onClick={() => setCustom(true)}>
            Custom
          </Chip>
        )}
      </ChipGroup>
      {showCustom && (
        <div className="grid gap-1.5">
          <Label htmlFor={inputId}>Custom minimum players</Label>
          <Input
            id={inputId}
            type="number"
            inputMode="numeric"
            min={0}
            defaultValue={filters.minPlayers}
            className="min-h-10"
            onChange={e => {
              const value = e.target.value
              if (/^\d{1,6}$/.test(value)) onChange({ minPlayers: Number(value) })
            }}
          />
        </div>
      )}
    </div>
  )
}

export function DateChips({
  filters,
  onChange,
  window,
  withCustom = false,
}: {
  filters: MetaFilters
  onChange: Patch
  window: { from: string; to: string }
  withCustom?: boolean
}) {
  const fromId = useId()
  const toId = useId()
  const [draft, setDraft] = useState(window)
  const invalid = draft.from > draft.to

  function edit(next: { from: string; to: string }) {
    setDraft(next)
    if (DAY.test(next.from) && DAY.test(next.to) && next.from <= next.to) {
      onChange({ datePreset: 'custom', from: next.from, to: next.to })
    }
  }

  return (
    <div className="grid min-w-0 gap-2">
      <ChipGroup label="Date">
        {DATES.map(([value, label]) => (
          <Chip key={value} pressed={filters.datePreset === value} onClick={() => onChange({ datePreset: value, from: null, to: null })}>
            {label}
          </Chip>
        ))}
        {withCustom && (
          <Chip
            pressed={filters.datePreset === 'custom'}
            onClick={() => {
              setDraft(window)
              onChange({ datePreset: 'custom', from: window.from, to: window.to })
            }}
          >
            Custom
          </Chip>
        )}
      </ChipGroup>
      {withCustom && filters.datePreset === 'custom' && (
        <div className="grid grid-cols-2 gap-2">
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={fromId}>From</Label>
            <Input id={fromId} type="date" value={draft.from} max={draft.to} className="min-h-10" onChange={e => edit({ ...draft, from: e.target.value })} />
          </div>
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor={toId}>To</Label>
            <Input id={toId} type="date" value={draft.to} min={draft.from} className="min-h-10" onChange={e => edit({ ...draft, to: e.target.value })} />
          </div>
          {invalid && (
            <p role="alert" className="col-span-2 text-sm text-destructive">
              The start date must be on or before the end date.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function TextSelect(props: {
  label: string
  value: string | null
  options: Array<{ value: string; label: string }>
  onChange: (value: string | null) => void
}) {
  const id = useId()
  const { label, value, options, onChange } = props
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        value={value ?? ''}
        onChange={e => onChange(e.target.value === '' ? null : e.target.value)}
        className="min-h-10 w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-sm"
      >
        <option value="">Any</option>
        {value !== null && !options.some(o => o.value === value) && <option value={value}>{value}</option>}
        {options.map(o => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  )
}

/** Every meta filter, applied as soon as it is touched (to the URL and the saved preference). Never downloads. */
export function FilterSheet(
  props: { open: boolean; onOpenChange: (open: boolean) => void; filters: MetaFilters; onChange: Patch; onReset: () => void } & FilterOptions,
): JSX.Element {
  const { open, onOpenChange, filters, onChange, onReset, window, periods, organizers, countries } = props
  return (
    <MetaSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Filters"
      description="Changes apply right away. Nothing is deleted, and nothing is downloaded without asking."
    >
      <div className="grid min-w-0 gap-4">
        <SourceChips filters={filters} onChange={onChange} />
        <DateChips filters={filters} onChange={onChange} window={window} withCustom />
        <ChipGroup label="Period">
          <Chip pressed={filters.period === 'current'} onClick={() => onChange({ period: 'current' })}>Current</Chip>
          <Chip pressed={filters.period === 'any'} onClick={() => onChange({ period: 'any' })}>Any</Chip>
          {periods.map(p => (
            <Chip key={p.id} pressed={filters.period === p.id} onClick={() => onChange({ period: p.id })}>
              {p.name}
            </Chip>
          ))}
        </ChipGroup>
        <ChipGroup label="Setting">
          {SETTINGS.map(([value, label]) => (
            <Chip key={value} pressed={filters.settings.includes(value)} onClick={() => onChange({ settings: toggle(filters.settings, value) })}>
              {label}
            </Chip>
          ))}
        </ChipGroup>
        <MinPlayerChips filters={filters} onChange={onChange} withCustom />
        <ChipGroup label="Best of">
          {BEST_OF.map(([value, label]) => (
            <Chip key={value} pressed={filters.bestOf.includes(value)} onClick={() => onChange({ bestOf: toggle(filters.bestOf, value) })}>
              {label}
            </Chip>
          ))}
        </ChipGroup>
        <ChipGroup label="Phase">
          {PHASES.map(([value, label]) => (
            <Chip key={value} pressed={filters.phase === value} onClick={() => onChange({ phase: value })}>
              {label}
            </Chip>
          ))}
        </ChipGroup>
        <ChipGroup label="Status">
          {STATUSES.map(([value, label]) => (
            <Chip key={value} pressed={filters.statuses.includes(value)} onClick={() => onChange({ statuses: toggle(filters.statuses, value) })}>
              {label}
            </Chip>
          ))}
        </ChipGroup>
        <TextSelect
          label="Organizer"
          value={filters.organizerId}
          options={organizers.map(o => ({ value: o.id, label: o.name }))}
          onChange={organizerId => onChange({ organizerId })}
        />
        <TextSelect
          label="Country"
          value={filters.country}
          options={countries.map(c => ({ value: c, label: c }))}
          onChange={country => onChange({ country })}
        />
        <div className="flex flex-wrap gap-2 pt-2">
          <Button variant="outline" className="min-h-11 flex-1" onClick={onReset}>
            Reset
          </Button>
          <Button className="min-h-11 flex-1" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </div>
      </div>
    </MetaSheet>
  )
}
