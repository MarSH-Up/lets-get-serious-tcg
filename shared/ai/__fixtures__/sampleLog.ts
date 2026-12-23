/**
 * The PTCG Live log of src/utils/__fixtures__/sampleGameLog.ts as a template:
 * {ME} and {OPP} stand for the two (invented) player names. Kept verbatim,
 * including the copy-paste damage ("PlTwos Turn", "on the BenchOne's",
 * "Pecharuntis", "Marput"), so the leak check is measured on real line shapes.
 */
export const SAMPLE_LOG_TEMPLATE = `Log 1  Setup
{ME} chose heads for the opening coin flip.
{ME} won the coin toss.
{ME} decided to go second.
{ME} drew 7 cards for the opening hand.
- 7 drawn cards.
   • Black Belt's Training, N's Zekrom, N's PP Up, N's Zorua, Boss's Orders, N's PP Up, Lillie's Determination
{OPP} drew 7 cards for the opening hand.
- 7 drawn cards.
{ME} played N's Zorua to the Active Spot.
{OPP} played Yveltal to the Active Spot.

{OPP}'s Turn
{OPP} drew a card.
{OPP} attached Punk Helmet to Yveltal in the Active Spot.
{OPP} played Poké Pad.
- {OPP} drew Scraggy.
- {OPP} shuffled their deck.
{OPP} played Scraggy to the Bench.
{OPP} ended their turn.

{ME}'s Turn
{ME} drew Special Red Card.
{ME} played N's Zekrom to the Bench.
{ME} played Lillie's Determination.
- {ME} shuffled 5 cards into their deck.
   • Black Belt's Training, N's PP Up, Boss's Orders, N's PP Up, Special Red Card
- {ME} drew 8 cards.
   • Babiri B Zoroark ex, Meowth ex, Basic Darkness Energy, Cyrano, N's Castle, Munkidori, Lillie's Determination
{ME} played N's Castle to the Stadium spot.
{ME} retreated N's Zorua to the Bench.
{ME}'s N's Zekrom is now in the Active Spot.
{ME} attached Basic Darkness Energy to N's Zorua on the Bench.
{ME} ended their turn.

{OPP}'s Turn
{OPP} drew a card.
{OPP} evolved Scraggy to Mega Scrafty ex on the Bench.
{OPP} played Lillie's Determination.
- {OPP} shuffled 4 cards into their deck.
- {OPP} drew 8 cards.
{OPP} attached Basic Darkness Energy to Yveltal in the Active Spot.
{OPP} played Munkidori to the Bench.
{OPP} played Pecharunt ex to the Bench.
{OPP} played Poké Pad.
- {OPP} drew Toxel.
- {OPP} shuffled their deck.
{OPP} played Toxel to the Bench.
{OPP}'s Yveltal used Clutch on {ME}'s N's Zekrom for 20 damage.

{ME}'s Turn
{ME} drew Poké Pad.
{ME} evolved N's Zorua to N's Zoroark ex on the Bench.
{ME}'s Zoroark ex used Trade.
- {ME} discarded Babiri Berry.
- {ME} drew 2 cards.
   • N's Zoroark ex, N's Zorua
{ME} played N's Zorua to the Bench.
{ME} played Poké Pad.
- {ME} drew N's Zorua.
- {ME} shuffled their deck.
{ME} played N's Zorua to the Bench.
{ME} played Cyrano.
- {ME} drew 3 cards.
   • N's Zoroark ex, N's Zoroark ex, Pecharunt ex
- {ME} shuffled their deck.
{ME} ended their turn.

{OPP}'s Turn
{OPP} drew a card.
{OPP} attached Basic Darkness Energy to Mega Scrafty ex on the Bench.
{OPP} played Janine's Secret Art.
- {OPP} attached Basic Darkness Energy to Pecharunt ex on the Bench.
- {OPP} attached Basic Darkness Energy to Mega Scrafty ex on the Bench.
- {OPP} shuffled their deck.
{OPP}'s Yveltal used Clutch on {ME}'s N's Zekrom for 20 damage.

{ME}'s Turn
{ME} drew Cyrano.
{ME} evolved N's Zorua to N's Zoroark ex on the Bench.
{ME} evolved N's Zorua to N's Zoroark ex on the BenchOne's N's Zoroark ex used Trade.
- {ME} discarded Cyrano.
- {ME} drew 2 cards.
   • Buddy-Buddy Poffin, Punk Helmet
{ME}'s N's Zoroark ex used Trade.
- {ME} discarded Buddy-Buddy Poffin.
- {ME} drew 2 cards.
   • N's PP Up, Lillie's Determination
{ME} attached Punk Helmet to N's Zoroark ex on the Bench.
{ME} played Pecharunt ex to the Bench.
{ME} played Lillie's Determination.
- {ME} shuffled 5 cards into their deck.
   • Meowth ex, Munkidori, Lillie's Determination, N's Zoroark ex, N's PP Up
- {ME} drew 8 cards.
   • Basic Darkness Energy, Basic Darkness Energy, Night Stretcher, Buddy-Buddy Poffin, Basic Darkness Energy, Basic Darkness Energy, Boss's Orders, N's PP Up
{ME}'s N's Zoroark ex used Trade.
- {ME} discarded Basic Darkness Energy.
- {ME} drew 2 cards.
   • Munkidori, Ultra Ball
{ME} played Munkidori to the Bench.
{ME} played N's PP Up.
- {ME} attached Basic Darkness Energy to N's Zoroark ex on the Bench.
Mttached Basic Darkness Energy to Munkidori on the Bench.
{ME}'s Munkidori used Adrena-Brain.
- {ME} moved 3 damage counters from {ME}'s N's Zekrom to {ME}'s Mega Scrafty ex.
{ME}'s Pecharunt ex used Subjugating Chains.
- {ME}'s N's Zoroark ex was switched with {ME}'s N's Zekrom to become the Active Pokémon.
- {ME}'s N's Zoroark ex is now Poisoned.
{ME}'s N's Zoroark ex is now in the Active Spot.
{ME}'s N's Zoroark ex used Night Joker on {OPP}'s Yveltal for 250 damage.
- {ME} chose Rampaging Thunder
{OPP}'s Yveltal was Knocked Out!
- 2 cards were discarded from {OPP}'s Yveltal.
   • Basic Darkness Energy, Punk Helmet
Punk Helmet was activated.
- {ME} put 4 damage counters on {OPP}'s N's Zoroark ex.
{ME} took a Prize card.
Yveltal was added to {ME}'s hand.
{OPP}'s Munkidori is now in the Active Spot.

Pokémon Checkup
1 damage counter was placed on {ME}'s N's Zoroark ex for the Special Condition Poisoned.

PlTwos Turn
{OPP} drew a card.
{OPP} attached Basic Darkness Energy to Mega Scrafty ex on the Bench.
{OPP} attached Air Balloon to Munkidori in the Active Spot.
{OPP} retreated Munkidori to the Bench.
{OPP}'s Mega Scrafty ex is now in the Active Spot.
{OPP}'s Mega Scrafty ex used Outlaw Leg on {ME}'s N's Zoroark ex for 160 damage.
- {ME} discarded Night Stretcher.
- {ME} discarded Energy Switch.
Punk Helmet was activated.
- {OPP} put 4 damage counters on {ME}'s Mega Scrafty ex.

Pokémon Checkup
1 damage counter was placed on {ME}'s N's Zoroark ex for the Special Condition Poisoned.

{ME}'s Turn
{ME} drew Munkidori.
{ME}'s N's Zoroark ex used Trade.
- {ME} discarded Buddy-Buddy Poffin.
- {ME} drew 2 cards.
   • N's Zoroark ex, Budew
{ME}'s N's Zoroark ex used Trade.
- {ME} discarded Budew.
- {ME} drew 2 cards.
   • Basic Darkness Energy, N's Reshiram
{ME} attached Basic Darkness Energy to N's Zoroark ex on the
{ME}'s N's Zoroark ex used Trade.
- {ME} discarded Ultra Ball.
- {ME} drew 2 cards.
   • Basic Darkness Energy, Boss's Orders
{ME}'s Munkidori used Adrena-Brain.
- {ME} moved 3 damage counters from {ME}'s N's Zoroark ex to {ME}'s Mega Scrafty ex.
{ME} retreated N's Zoroark ex to the Bench.
{ME}'s N's Zoroark ex is now in the Active Spot.
{ME}'s Pecharunt ex used Subjugating Chains.
- {ME}'s N's Zoroark ex was switched with {ME}'s N's Zoroark ex to become the Active Pokémon.
- {ME}'s N's Zoroark ex is now Poisoned.
{ME}'s N's Zoroark ex is now in the Active Spot.
{ME}'s N's Zoroark ex used Night Joker on {OPP}'s Mega Scrafty ex for 250 damage.
- {ME} chose Rampaging Thunder
{OPP}'s Mega Scrafty ex was Knocked Out!
- 4 cards were discarded from {OPP}'s Mega Scrafty ex.
   • Basic Darkness Energy, Basic Darkness Energy, Basic Darkness Energy, Scraggy
{OPP}'s Mega Scrafty ex used Counterattacking Crest.
- Marput 5 damage counters on {OPP}'s N's Zoroark ex.
{ME} took 3 Prize cards.
Ultra Ball was added to {ME}'s hand.
Night Stretcher was added to {ME}'s hand.
Buddy-Buddy Poffin was added to {ME}'s hand.
{OPP}'s Munkidori is now in the Active Spot.

Pokémon Checkup
1 damage counter was placed on {ME}'s N's Zoroark ex for the Special Condition Poisoned.

{OPP}'s Turn
{OPP} drew a card.
{OPP} played Poké Pad.
- {OPP} drew Toxtricity.
- {OPP} shuffled their deck.
{OPP} evolved Toxel to Toxtricity on the Bench.
{OPP} played Energy Recycler.
- {OPP} shuffled 4 cards into their deck.
   • Basic Darkness Energy, Basic Darkness Energy, Basic Darkness Energy, Basic Darkness Energy
{OPP}'s Toxtricity used Sinister Surge.
- {OPP} attached Basic Darkness Energy to Pecharunt ex on the Bench.
- {OPP} shuffled their deck.
- {OPP} put 2 damage counters on {OPP}'s Pecharunt ex.
{OPP} retreated Munkidori to the Bench.
{OPP}'s Pecharuntis now in the Active Spot.
{OPP}'s Pecharunt ex used Irritated Outburst on {ME}'s N's Zoroark ex for 240 damage.
- Damage breakdown:
   • 4 Prize cards: 240 damage

{ME}'s N's Zoroark ex was Knocked Out!
- 4 cards were discarded from {ME}'s N's Zoroark ex.
   • Basic Darkness Energy, Basic Darkness Energy, N's Zorua, Punk Helmet
Punk Helmet was activated.
- {OPP} put 4 damage counters on {ME}'s Pecharunt ex.
{OPP} took 2 Prize cards.
A card was added to {OPP}'s hand.
A card was added to {OPP}'s hand.
{ME}'s N's Zoroark ex is now in the Active Spot.

{ME}'s Turn
{ME} drew Secret Box.
{ME} attached Basic Darkness Energy to N's Zoroark ex in the Active Spot.
Opponent conceded. {ME} wins.`

/** The two lines whose copy-paste damage glued a raw name fragment into the text. */
export const MANGLED_NAME_LINES = [
  'PlTwos Turn',
  "{ME} evolved N's Zorua to N's Zoroark ex on the BenchOne's N's Zoroark ex used Trade.",
]

export function fillSampleLog(me: string, opponent: string): string[] {
  return SAMPLE_LOG_TEMPLATE.replaceAll('{ME}', me).replaceAll('{OPP}', opponent).split('\n')
}
