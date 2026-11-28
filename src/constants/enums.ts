export const SESSION_TYPES = [
  { value: 'testing',          label: 'Testing session' },
  { value: 'league',           label: 'League' },
  { value: 'league_challenge', label: 'League Challenge' },
  { value: 'league_cup',       label: 'League Cup' },
  { value: 'regional',         label: 'Regional Championship' },
  { value: 'international',    label: 'International Championship' },
  { value: 'worlds',           label: 'World Championship' },
  { value: 'special',          label: 'Special Event' },
  { value: 'prerelease',       label: 'Pre-Release' },
  { value: 'online',           label: 'Online' },
] as const

export const MATCH_RESULTS = [
  { value: 'win', label: 'WIN' },
  { value: 'loss', label: 'LOSS' },
  { value: 'tie', label: 'TIE' },
] as const

export const OPPONENT_CONFIDENCE = [
  { value: 'certain', label: 'Certain' },
  { value: 'likely', label: 'Likely' },
  { value: 'unsure', label: 'Unsure' },
] as const

export const SETUP_QUALITY = [
  { value: 1, label: '1 — Bricked' },
  { value: 2, label: '2 — Rough' },
  { value: 3, label: '3 — Okay' },
  { value: 4, label: '4 — Good' },
  { value: 5, label: '5 — Perfect' },
] as const

export const BRICK_LEVELS = [
  { value: 'none', label: 'None' },
  { value: 'mild', label: 'Mild' },
  { value: 'moderate', label: 'Moderate' },
  { value: 'heavy', label: 'Heavy' },
] as const

export const PRIMARY_CAUSES = [
  { value: 'setup_brick', label: 'Setup brick' },
  { value: 'prize_trade_lost', label: 'Lost prize trade' },
  { value: 'misplay', label: 'Pilot error' },
  { value: 'outpaced', label: 'Opponent was faster' },
  { value: 'matchup_disadvantage', label: 'Bad matchup' },
  { value: 'list_issue', label: 'Wrong list for meta' },
  { value: 'prized_key_card', label: 'Key card prized' },
  { value: 'opponent_luck', label: 'Opponent opened perfectly' },
  { value: 'correct_loss', label: 'Correct play, still lost' },
] as const

export const GAME_FORMATS = [
  { value: 'standard', label: 'Standard' },
  { value: 'expanded', label: 'Expanded' },
  { value: 'unlimited', label: 'Unlimited' },
] as const

export const FAMILIARITY = [
  { value: 'new', label: 'New matchup' },
  { value: 'some', label: 'Some experience' },
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'expert', label: 'Expert' },
] as const

export const PRIZE_IMPACTS = [
  { value: 'none', label: 'None' },
  { value: 'minor', label: 'Minor' },
  { value: 'major', label: 'Major' },
  { value: 'decisive', label: 'Decisive' },
] as const

export const PLAYAROUND_QUALITY = [
  { value: 'ignored', label: 'Ignored prizes' },
  { value: 'attempted', label: 'Attempted to play around' },
  { value: 'well_played', label: 'Well played' },
] as const

export const CARD_ROLES = [
  { value: 'starter', label: 'Starter' },
  { value: 'engine', label: 'Engine' },
  { value: 'attacker', label: 'Attacker' },
  { value: 'recovery', label: 'Recovery' },
  { value: 'gust', label: 'Gust' },
  { value: 'stadium', label: 'Stadium' },
  { value: 'draw_search', label: 'Draw / Search' },
  { value: 'pivot', label: 'Pivot' },
  { value: 'tech', label: 'Tech' },
  { value: 'finisher', label: 'Finisher' },
  { value: 'energy', label: 'Energy' },
  { value: 'other', label: 'Other' },
] as const
