import type { TournamentClassification } from '../providers/types'
import type { MetaTournament } from './types'
import { COMPLETED_AFTER_HOURS } from './limits'

type TournamentStatus = TournamentClassification['status']

/** Status from the start date alone: future → unknown, younger than the threshold → live, else completed. */
export function inferStatus(dateIso: string, now: Date): TournamentStatus {
  const started = new Date(dateIso).getTime()
  if (Number.isNaN(started)) return 'unknown'
  const age = now.getTime() - started
  if (age < 0) return 'unknown'
  if (age < COMPLETED_AFTER_HOURS * 3_600_000) return 'live'
  return 'completed'
}

/** Read-time status: Limitless Play rows are inferred from the date, other sources keep what they declared. */
export function tournamentStatus(
  t: Pick<MetaTournament, 'provider' | 'date' | 'classification'>,
  now: Date,
): TournamentStatus {
  if (t.provider === 'limitless-play') return inferStatus(t.date, now)
  return t.classification.status
}
