[Documentation index](../../DOCUMENTATION.md)

## 6 Trap and trigger system

## 6.1 Registry

`src/traps/registry.ts` defines each type as:

```ts
interface TrapTypeDef {
  id: string;
  label: string;
  category: "trigger" | "effect" | "both";
  footprint: "cell" | "area" | "edge" | "wall";
  icon: string;
  params: ParamSchema[];
  description?: string;
}

interface ParamSchema {
  key: string;
  label: string;
  type: "dice" | "enum" | "int" | "bool" | "text" | "levelCell" | "sprite" | "sound" | "musicArea"; // musicArea: a music area's name; sound: a project sound's name, a file or a URL; sprite: "" = placeholder or default art, null = none (nothing drawn); `noNone: true` on a param means none isn't offered (a door's frame and panes)
  default: unknown;
  options?: readonly string[];   // enum
  min?: number; max?: number;    // int
  help?: string;
}
```

The Inspector builds its form from `params`. On placement, an object's `props` is initialised with every default. Adding
a type therefore requires a registry entry. It also requires a handler in `simulate.ts` if the effect needs behaviour
beyond generic damage.

**Footprints:**
- `cell`: the object's own cell.
- `area`: the object's own cell plus `area[]`.
- `edge`: the object's own cell plus `to`.
- `wall`: the object's cell, mounted on the wall opposite `facing` (`facing` is the way the object faces, into the room:
  a button on the south wall of its cell faces north). `mountWall(o)` in `src/traps/target.ts` is the one helper for
  that wall (`(facing + 2) % 4`), and `isWallMounted(o)` is true for a `wall` footprint or Display as = wall, except
  teleporters (their Facing is the way the party faces on arrival; set to Display as = wall they are drawn on the wall
  Facing names, via `decalWall(o)`). A checkpoint set to Display as = wall is mounted opposite its Facing like any wall
  object, while its Facing is still the way the party faces on restore and Preview start; with no solid wall in the
  mount cell (`effectiveDisplay(level, o)`, `src/traps/target.ts`; an open cell, a door or a blocking illusory wall
  counts as no wall) it is drawn as a billboard instead.

## 6.2 Common parameter groups

### Damage

*Keys:* `damage`, `damageType`

Dice expression. The types are `piercing`, `slashing`, `bludgeoning`, `poison`, `fire`, `cold`, `acid`, `lightning`,
`magic` and `drowning` (`DAMAGE_TYPES` in `src/model/damage.ts`). The pickers (traps, monsters, the player start, a
fluid's contact damage) don't offer `drowning`, which is what a full cell of fluid deals; a saved `drowning` plays as
such and the picker shows it. A saved word is trimmed and lowercased; an unknown or missing one plays as the default (a
trap: its type's default; melee: `slashing`) and isn't rewritten.

### Save

*Keys:* `saveVs`, `onSave`, `saveTarget`

`none`, `death`, `wands`, `paralysis`, `breath`, `spells`, `petrify` (Old School Essentials categories). `negate` or
`half`. Integer 2–20 (d20 ≥ target).

### Re-arm

*Keys:* `rearm`, `rearmTurns`

`once`, `reset` (after `rearmTurns` turns), `always`.

### Concealment

*Keys:* `hidden`, `detectChance`

Boolean. Chance in 6. In play, a hidden trap is spotted automatically: each time the party enters a cell (a move, or
arriving on a level) or turns in place, every hidden, unseen, unspent, unbroken trap (not a snapped tripwire or quest
token trigger) that covers the cell in front of it (a pressure plate, any cell of a tripwire or area, a cell trap; a
wall trap from its own cell facing the wall it is mounted on, opposite its `facing`) rolls 1d6 on the seeded rng and is
spotted on a roll up to its chance. 0 never spots, 6 always does (no roll). Every entry or turn is a fresh roll;
waiting, interacting and `rebuild()` don't roll. Disabled traps still roll. A hidden trap that goes off is revealed too.
A spotted trap is drawn and reported by the `trapdetected` event. Area / room triggers have the param too (default 2).

Wiring is never spotted or revealed, as there is nothing to see: `broadcast`, `ending`, `questToken`, `receiver`, `sea`,
`timer`, `tokenTrigger` and `voice`, whatever their chance.

### Disarming

*Keys:* `disarmChance`, `disarmSetsOff`

Chance in 6 (default 2, **pits 0**; 0 = can't be disarmed). Boolean (default off): a failed attempt sets the trap off.
On the traps the party can disarm: pressure plates, tripwires, area triggers, treasure tampers, glyphs, darts, spikes,
gas, falling blocks, pits, slides, flashes, sprays, needles and the blades (axe, disc). Not on doors, levers, buttons,
timers, receivers, broadcasts, setters, illusory walls and the like. Optional: an old project without them gets the
defaults. See "Disarming" in 7.2.

### State

*Keys:* `startsEnabled`

Boolean.

### Magical

*Keys:* `magical`

Boolean. On every trap type except the illusory wall (its `dispelledBy` already says whether detect magic opens it) and
the logic gates (never hidden), just before `startsEnabled`. Defaults **on** for `glyph`, `teleport`, `flash` and
`illusionMonster` (`MAGICAL_DEFAULT_TYPES` in `src/traps/registry.ts`), off for the rest. Detect magic (section 7.2)
spots a hidden magical trap with no roll and sees through a magical Illusory monster. It only matters on traps that can
be hidden and on Illusory monsters; on the rest (checkpoint, door, ...) it changes nothing. A missing or non-boolean
value reads as the type's default (`isMagical` in `src/traps/detectMagic.ts`).

### Trigger

*Keys:* `who`, `delay`, `maxActivations`

`player`, `monster` (monsters walking on or off it), `furniture`, `any` (all three). Delay in turns before links fire
(it applies to all of the trigger's links). 0 means unlimited activations. Which event fires which link is set on each
link, not on the trigger (section 6.5); older saves' trigger `event` is moved onto its links on load.

### Notes

**Dice expressions.** Accepted forms are `NdM`, `dM`, `NdM+K`, `NdM-K` and a flat integer, with whitespace allowed
(`1 ≤ N ≤ 100`, `1 ≤ M ≤ 1000`). Results are clamped at 0. Parsing is done by `parseDice` in `src/traps/dice.ts`.
`rollDice(text, rng)` accepts any `() => number` in [0, 1), including atomic-core's `makeRng(seed)`.

## 6.5 Links

A link connects a source object to a target object. Any object may be a source, so effects can chain: for example, darts
→ alarm. A Sign (section 5) is a source too: its links fire each time it is read (they ignore `delay`). Signs cannot be
link targets. A **monster** can be a target: a link into a dormant monster releases it, whatever the action (section
7.5); into an awake, released or dead one it does nothing. **Furniture that gives light** (section 5)
can be a target too, as a placed Light can (section 6.4b), with the actions below; links into other furniture do
nothing. A placed Light can't be a source. Link actions:

| Action | Effect on target |
| --- | --- |
| `activate` | Fire the target (section 7.2). |
| `toggle` | Invert `enabled`. |
| `enable` / `disable` | Set `enabled`. |
| `open` / `close` | Set the target's open state (drain, door lock). |
| `lock` / `unlock` | On a Door: lock it or unlock it (`door` event with op `lock`/`unlock`). On loot: lock it or unlock it. On a legacy Door lock: `lock` closes it and `unlock` opens it. On any other trap: same as `disable` / `enable`. |

On a **light** (a placed Light, or furniture that gives light), `activate` and `toggle` switch it, `enable`, `open` and
`unlock` light it, and `disable`, `close` and `lock` put it out. Nothing happens when it is so already, or when it is
destroyed.

On a **Timer**, `activate`, `enable` and `toggle` to enabled enable it and (re)start its countdown; `disable` and
`toggle` to disabled cancel a running countdown. Restarting a running Timer replaces its countdown, so it never fires
twice for one start.

**Link events.** Each link also has an `event` (`LinkEvent`): which of its source's events fires it. `"any"` fires on
every event the source has; the others name one. The events a trigger offers are its type's (section 6.3: plate and area
`enter`/`leave`, tripwire `enter`, wall button `interact`, lever and Quest token trigger with a condition `on`/`off`,
treasure tamper `tamper`); receivers, timers, glyphs, Quest token triggers without a condition, signs, destructible
furniture and effects used as sources offer only `"any"`. The rules (`src/traps/linkEvents.ts`):

- **Several links per target.** A trigger may hold several links to one target, e.g. a plate's `enter: open` and
  `leave: close` into a door. Only an exact duplicate (same source, target, event and action) is refused. `any` next to
  a specific link (say `any: toggle` and `enter: open`) is allowed: both fire on enter, in list order.
- **Counting.** Only one event counts toward Fire once / re-arm, Max activations, the hidden-trap reveal and the trigger
  look: the first event of a pair (`enter` of `enter`/`leave`, `on` of `on`/`off`), or the type's only event. A plate
  whose links all listen to `leave` (and an off-only lever) counts its `leave` (`off`) instead.
- **Release.** The second event of a pair (`leave`, `off`) fires only if its partner went off: the plate is *held* (its
  counted enter went off and nobody has left since; `TrapState.held`; a Quest token trigger's `on` holds it the same
  way) or the lever is on. It is never blocked or counted: it ignores `enabled`, Fire once, Re-arm turns and Max
  activations, and doesn't reveal. Only disarmed or broken stop it. The first leave releases the plate, and later leaves
  fire nothing until the next enter goes off. So a crate left on a plate while the party steps off still fires the leave
  link; a second occupant arriving on a held plate fires the counted enter again.
- **Unlistened events.** With links, an event none of them listens to does nothing (a lever still flips, unblocked and
  uncounted, and reports it). With no links at all, the counted event still goes off (it counts, re-arms and reveals).
- **Delay** stays on the trigger and applies to all of its links. A queued firing remembers its event.
- **Per-object legacy events.** An older save's trigger whose Event isn't one its type now offers (a plate set to
  `interact`, a lever set to `enter`) keeps that event on its links. The object then offers it for as long as one of its
  own links carries it (the Inspector's menu shows it for that object only, and the simulator watches for it on that
  object only), and it counts on its own, unpaired. A plate or other trigger with an `interact` or `tamper` link is
  clickable in play.
- **Load migration.** Projects, level files and game exports saved before per-link events have no `event` on their
  links. On load (`migrateLinkEvents` in `src/model/serialize.ts`) each such link gets its trigger's old Event, or the
  old default (plate, tripwire and area `enter`, button and lever `interact`, tamper `tamper`) when it was unset. When
  that is the type's only event (tripwire `enter`, button `interact`, tamper `tamper`), or the source is a lever on
  `interact` (or `tamper`), the link becomes `any` (a lever used to fire on every flip). Links from every other source
  become `any`. The trigger's `event` prop is then removed. A link `event` that isn't a `LinkEvent` is migrated like a
  missing one (a level file with one is rejected). Migrated levels play as before, except: a lever with Fire once,
  Re-arm turns or Max activations now counts only its on flips (so a Fire once lever can go on and back off once); a
  trigger with no links goes off on its counted event (a plate's enter) even if its old Event was leave; and
  hand-written levels whose links have no `event` are read as old links (a plate link gets the plate's Event prop or
  `enter`, not `any`).

In the editor the Inspector's **Links out** groups links by target: a header with the target's name (click to select it)
and a **+** that adds another link to it with the next unused event and the opposite action (open/close, enable/disable,
lock/unlock), then one row per link with its event (shown when the source offers two or more events, or the link carries
a specific one), its action and ✕. The **new links:** row sets the Link tool's event and action; a source that doesn't
offer the chosen event gets `any`. The map draws one arrow per source/target pair (solid when every link is `activate`)
with the links' labels (`enter: open`, or just the action for `any`) stacked above its middle.

**NPCs and links.** NPCs (section 5, "NPCs") are neither link sources nor targets: the Link tool never starts a link
from one (on a shared cell it starts from the other object there) and refuses one into or out of an NPC ("NPCs can't be
linked").

**Links from a rest point.** A rest point's links name its ambush templates (section 7 "Rest points"): the Link tool
only links it to monsters ("A rest point links only to monsters (its ambush templates)"), saves each as `any`/`activate`
whatever its defaults, refuses a second link to the same monster ("Already linked"), and warns "Linked: set it Dormant
so it can be copied" for an awake one (only Dormant monsters are copied). Nothing links into a rest point ("Nothing
links into a rest point"), and the Inspector offers no event or action for these links (it lists them as "ambush"). The
simulator ignores them: they never release the template.

**Links into gates.** A link into a logic gate (section 6.3) is an input: the Link tool always saves it as
`any`/`activate` whatever its defaults, refuses a second link from the same source ("Already an input"), and the **+**
refuses a gate target ("A source is one input"). The simulator ignores the event and action of a hand-edited one. In the
Inspector the source's **Links out** shows such a group as one row reading "input" with ✕ (removing every link from that
source to the gate), with no event or action selects; the gate's own Inspector lists its **Inputs** (one row per source
with its kind: "held/on", "pulse, N turns" or "pulse, latched", and ✕), warns when it has no inputs, no links out, is a
NOT with several inputs (NOR) or feeds back into itself, and its links out offer `on`, `off` and `any`. The map draws
links into a gate as solid arrows labelled `input`.
