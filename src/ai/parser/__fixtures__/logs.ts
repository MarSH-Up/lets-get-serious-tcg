/**
 * Fictional PTCG Live style logs for parser v2 tests. Players and cards are
 * invented; nothing here comes from a real game or a real account. The names
 * are the thing being anonymized, so tests assert they never appear in output.
 */

export const ME = 'player-01'
export const OPPONENT = 'player-02'

const CLEAN_TEMPLATE = `Log 1  Setup
{ME} chose heads for the opening coin flip.
{ME} won the coin toss.
{ME} decided to go second.
{ME} drew 7 cards for the opening hand.
- 7 drawn cards.
   • Testmon, Testmon, Probe Energy, Probe Energy, Tester's Plan, Othermon, Probe Energy
{OPP} drew 7 cards for the opening hand.
- 7 drawn cards.
{ME} played Testmon to the Active Spot.
{OPP} played Othermon to the Active Spot.
{OPP} played Othermon to the Bench.

{OPP}'s Turn
{OPP} drew a card.
{OPP} attached Probe Energy to Othermon in the Active Spot.
{OPP} played Tester's Plan.
- {OPP} drew 2 cards.
- {OPP} shuffled their deck.
{OPP} ended their turn.

{ME}'s Turn
{ME} drew Testmon ex.
{ME} attached Probe Energy to Testmon in the Active Spot.
{ME} played Testmon ex to the Bench.
{ME}'s Testmon used Probe Beam on {OPP}'s Othermon for 90 damage.
{OPP}'s Othermon was Knocked Out!
- 2 cards were discarded from {OPP}'s Othermon.
   • Probe Energy, Probe Energy
{ME} took a Prize card.
Probe Energy was added to {ME}'s hand.
{OPP}'s Othermon is now in the Active Spot.
{ME} ended their turn.

Pokémon Checkup
{OPP}'s Othermon is now Poisoned.

{OPP}'s Turn
{OPP} drew a card.
{OPP} evolved Othermon to Othermon ex on the Bench.
{OPP}'s Othermon ex used Test Slash on {ME}'s Testmon for 30 damage.
{OPP} put 2 damage counters on {ME}'s Testmon.
{OPP} ended their turn.

{ME}'s Turn
{ME} drew a card.
{ME} retreated Testmon to the Bench.
{ME}'s Testmon ex is now in the Active Spot.
{ME} attached Probe Energy to Testmon ex in the Active Spot.
{ME} discarded Tester's Plan.
{ME}'s Testmon ex used Probe Beam on {OPP}'s Othermon ex for 240 damage.
{OPP}'s Othermon ex was Knocked Out!
- 3 cards were discarded from {OPP}'s Othermon ex.
   • Probe Energy, Probe Energy, Othermon
{ME} took 2 Prize cards.
Testmon was added to {ME}'s hand.
Probe Energy was added to {ME}'s hand.
{ME} ended their turn.

{OPP}'s Turn
{OPP} drew a card.
{OPP}'s Othermon used Test Slash on {ME}'s Testmon ex for 60 damage.
{ME}'s Testmon ex was Knocked Out!
- 2 cards were discarded from {ME}'s Testmon ex.
   • Probe Energy, Probe Energy
{OPP} took a Prize card.
A card was added to {OPP}'s hand.
{ME}'s Testmon is now in the Active Spot.
{OPP} ended their turn.

{ME}'s Turn
{ME} drew Tester's Plan.
{ME} played Tester's Plan.
- {ME} drew 3 cards.
   • Testmon, Probe Energy, Probe Energy
- {ME} shuffled 2 cards into their deck.
{ME} attached Probe Energy to Testmon in the Active Spot.
{ME}'s Testmon used Probe Beam on {OPP}'s Othermon for 150 damage.
{OPP}'s Othermon was Knocked Out!
{ME} took 3 Prize cards.
Othermon was added to {ME}'s hand.
Tester's Plan was added to {ME}'s hand.
Probe Energy was added to {ME}'s hand.
{ME} wins.`

const CONCEDED_TEMPLATE = `Log 1  Setup
{OPP} chose tails for the opening coin flip.
{ME} won the coin toss.
{ME} decided to go first.
{ME} drew 7 cards for the opening hand.
- 7 drawn cards.
   • Testmon, Probe Energy, Probe Energy, Tester's Plan, Othermon, Testmon ex, Probe Energy
{OPP} drew 7 cards for the opening hand.
- 7 drawn cards.
{ME} played Testmon to the Active Spot.
{OPP} played Othermon to the Active Spot.

{ME}'s Turn
{ME} drew a card.
{ME} attached Probe Energy to Testmon in the Active Spot.
{ME} ended their turn.

{OPP}'s Turn
{OPP} drew a card.
{OPP} attached Probe Energy to Othermon in the Active Spot.
{OPP}'s Othermon used Test Slash on {ME}'s Testmon for 30 damage.

{ME}'s Turn
{ME} drew a card.
{ME}'s Testmon used Probe Beam on {OPP}'s Othermon for 60 damage.
{ME} ended their turn.
Opponent conceded. {ME} wins.`

const TRUNCATED_TEMPLATE = `Log 1  Setup
{ME} chose heads for the opening coin flip.
{ME} won the coin toss.
{ME} decided to go first.
{ME} drew 7 cards for the opening hand.
- 7 drawn cards.
   • Testmon, Probe Energy, Probe Energy, Tester's Plan, Othermon, Testmon ex, Probe Energy
{OPP} drew 7 cards for the opening hand.
- 7 drawn cards.
{ME} played Testmon to the Active Spot.
{OPP} played Othermon to the Active Spot.

{ME}'s Turn
{ME} drew a card.
{ME} attached Probe Energy to Testmon in the Active Spot.
{ME} ended their turn.

{OPP}'s Turn
{OPP} drew a card.
{OPP}'s Othermon used Test Slash on {ME}'s Testmon for 30 damage.
{OPP} took a Prize card.
{OPP} attached Probe Energy to Othermon on the`

/** Fills in the two player names; the hostile-name tests use this with awkward names. */
export function withNames(template: string, me: string, opponent: string): string {
  return template.split('{ME}').join(me).split('{OPP}').join(opponent)
}

/** player-01 goes second, takes 1 + 2 + 3 prizes in 6 turns and wins. */
export const CLEAN_GAME = withNames(CLEAN_TEMPLATE, ME, OPPONENT)
export const CLEAN_TEMPLATE_TEXT = CLEAN_TEMPLATE

/** The opponent concedes after three turns. */
export const CONCEDED_GAME = withNames(CONCEDED_TEMPLATE, ME, OPPONENT)

/** The paste stops in the middle of a line, with no result. */
export const TRUNCATED_GAME = withNames(TRUNCATED_TEMPLATE, ME, OPPONENT)

/**
 * Copy-paste damage: a turn header with the name eaten, an actor cut short, two
 * lines glued together, a name glued to the next word, a verb eaten, garbage.
 * Names are written out literally because the corruption is the point.
 */
export const MANGLED_GAME = `Log 1  Setup
player-01 won the coin toss.
player-01 decided to go second.
player-01 drew 7 cards for the opening hand.
- 7 drawn cards.
   • Testmon, Testmon, Probe Energy, Probe Energy, Tester's Plan, Othermon, Probe Energy
player-02 drew 7 cards for the opening hand.
- 7 drawn cards.
player-01 played Testmon to the Active Spot.
player-02 played Othermon to the Active Spot.

player-02's Turn
player-02 drew a card.
player-02 ended their turn.

Pl-01s Turn
player-01 drew a card.
player-0 attached Probe Energy to Testmon in the Active Spot.
player-01 evolved Testmon to Testmon ex on the Benchplayer-02's Othermon used Test Slash.
player-01drew a card.
Mttached Probe Energy to Testmon on the Bench.
%%x!q Zk9#garbled linezzz ~~
player-01 ended their turn.

player-02's Turn
player-02 drew a card.
player-02's Othermon used Test Slash on player-01's Testmon for 30 damage.
layer-02's Othermon is now in the Active Spot.

player-01's Turn
player-01 drew a card.
`
