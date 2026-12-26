[Documentation index](../../DOCUMENTATION.md)

## 7a Simulation semantics

`createSimulator(level, rng)` in `src/traps/simulate.ts` is a pure module with no DOM or engine dependency. Its output
is deterministic for a given `rng`. The preview uses it, and a game may reuse it directly or treat this section as the
reference behaviour.

```ts
interface TurnInput {
  turn: number;
  player: CellRef;               // cell after this turn's action
  prev: CellRef;                 // cell before it
  interact?: CellRef | null;     // cell acted on this turn (usually the faced cell)
  interactRemote?: boolean;      // the interact was a click on a far cell (Click range): nothing underfoot is used (loot, signs, interact/tamper triggers); a lever or wall button fires when `interact` is the wall cell it is mounted on and the party is on its open side (the half-plane on its Facing side)
  attack?: CellRef | null;       // the party attacks the monster on this cell this turn: a bump, click or interact (section 7.5)
  walkable?: (x: number, z: number) => boolean; // can a monster step here (walls, closed doors, blockers)?
  opaque?: (x: number, z: number) => boolean;   // does this cell block a monster's sight?
  party?: Combatant;             // the party's { ac, attackBonus, damage, down? }; default AC 9, +0, 1d6
  order?: string[];              // monster ids in initiative order: they act first, in this order (section 7.5)
  only?: string[];               // when set, only these monsters act this step (the opening strike)
  gasAt?: GasAt;                 // the level's gas now, (x, z) => { sourceId, density } | null (the session's gas world); monsters won't step into it (section 7.5). Default: no gas
  doorShut?: (x: number, z: number) => boolean;     // was there a closed door here when the step began? It stops rolling furniture. Default: none
  fluidLevelAt?: (x: number, z: number) => number;  // the drawn fluid level here (0 = dry); it slows rolling furniture. Default: dry
}
interface SimEvent {
  kind: "trigger" | "effect" | "damage" | "monster" | "loot" | "message" | "teleport" | "state" | "broadcast"
      | "token" | "combat" | "move" | "alert" | "engage" | "furniture" | "roll";
  turn: number;
  text: string;
  sourceId?: string;
  amount?: number;
  damageType?: DamageType;      // set on every "damage", "monster" and "furniture" event (section 6.2)
  lethal?: boolean;
  destination?: { levelId: string; x: number; z: number };
  token?: { key: string; op: "set" | "clear" | "increment" | "decrement"; value: string | number | boolean }; // a Quest token setter fired
  monster?: { id: string; amount: number; lost?: number; hp: number; dead: boolean }; // a trap or the party hurt a monster (amount dealt; lost = HP actually lost)
  furniture?: { id: string; amount: number; hp: number; maxHp: number; destroyed: boolean; dropped: FloorItem[] }; // a trap hurt destructible furniture
  combat?: CombatRoll;           // the melee roll behind a "monster"/"damage" hit or a "combat" miss
  cast?: MonsterCast;             // a "cast" event: a monster began, cast or lost a spell
  move?: { id: string; from: CellRef; to: CellRef }; // a monster stepped
  roll?: { id: string; from: CellRef; to: CellRef; energy: number; stopped?: RollStop; push?: CellRef }; // a falling block's piece rolled one cell (push = where the party was shoved), or came to rest (stopped; from = to)
  engage?: { id: string; engaged: boolean }; // a monster joined or left the fight (only on a change)
  loot?: { id: string; gold: number; gems: number[]; items: string[]; entries: ItemFound[]; spilled: FloorItem[]; opened: boolean; firstOpen: boolean }; // the player opened loot
  fx?: TrapFx;                   // particle effect to draw (src/runtime/trapFx.ts; its colour ramps snap to the nearest colours of the level palette)
  gas?: { x: number; z: number; size: number; fadeTurns: number; variant: "poison" | "sleep" | "mist" | "acid" }; // a gas trap's release: the puff the session adds to the level's gas (its cell, Cloud size, Fades over, gas type)
  fxStop?: string;               // stop the lingering effect from this source
  detected?: { id: string; trapType: string; x: number; z: number; how: "passive" | "trigger" | "magic" }; // the party saw a hidden trap
}
const sim = createSimulator(level, makeRng(seed));
const events = sim.step({ turn, player, prev, interact });
```

Every `damage`, `monster` and `furniture` event carries `damageType`.
`sim.damageFurniture(id, amount, turn, player, type?)` takes the type of the host's hit (default `slashing`).
`sim.damageMonster(id, amount, turn, player, type, provoke)` and `sim.heal(id, amount)` are the host's hit on a monster
and its healing (section 11.5h).

**`TrapFx`** (on `SimEvent.fx`): `{ preset, cells, facing?, from?, to?, turns?, direction?, speed?, density? }`. Gas
presets: `gasPuff:<variant>` (a gas trap's release: a one-shot burst on its cell) and `gasCloud:<variant>` (the drifting
cloud the session plays per cloud under the source id `gas:<trapId>`, with `turns: 0`, re-played on every gas change and
stopped when the cloud is gone). `density` is set on `gasCloud` only: each cell's gas mass, parallel to `cells`; the
cells are drawn in three bands (thin below 0.35, mid below 0.7, thick from 0.7; a missing density counts as thick) at 8,
16 and 30 particles per cell per second, at most 240 per band. `variant` is `poison`, `sleep`, `mist` or `acid`. (The
former `gas:<variant>` preset is gone.)

**Gas exposure.** `sim.gasExposure(turn, gasAt, player?)` (type `GasAt` from `src/traps/gas.ts`:
`(x, z) => { sourceId, density } | null`) hurts whoever ends the turn in a gas cloud: for each gas trap in level order,
whatever its enabled, spent or disarmed state, the party, active (not dormant, not dead) monsters and, for poison and
acid, destructible standing furniture on cells where `gasAt` names that trap with `density >= GAS_THRESHOLD` (0.1) are
gassed once: one damage roll per trap per turn, each victim saving separately through the normal save path (so
`skillcheck` checks fire), `damage` / `monster` / `furniture` events with `sourceId` the trap and the trap's damage
type, log text "… — in the \<variant> gas". Sleep gas: the party only, a save, "\<trap> — the sleep gas — you fall
asleep" (or "(saved)"); mist: nothing. Pending work and the gates then settle as after `fire` (a kill fires death
links). Pure: the session supplies `gasAt` from its gas world and calls it once a turn after its gas step (section 7.1).
It also becomes the gas reading monsters avoid for spawns and releases outside `step`.

**Quest token triggers.** `sim.checkTokens(turn, getToken, fired, player?, surroundings?)` sets off every `tokenTrigger`
(section 6.3) whose token or condition reads differently from `TrapState.tokenSeen`: the token's value as JSON (`""` for
a missing one), or `"1"` / `"0"` for a condition met or not. `tokenSeen` is updated even when the trigger can't fire.
`getToken` is `(key) => value | undefined`. `fired` (a `Set<string>` the call adds to) bounds a chain: start with an
empty one, settle the returned events (apply their `token` changes), and call again with the same set until it returns
`[]` or adds nothing to the set; a trigger that would repeat an event only emits a `message` ("token loop, stopped").
Pending work and the gates settle as after `fire`. Before the level's first step it first starts the timers (they count
from that step, the next turn) and the gates. `surroundings` is `{ walkable, destroyerAt }`, as in `step`, for what it
sets off then; when nothing differs it returns `[]` and changes nothing. The simulator option `startToken: (key) =>
value | undefined` gives the starting tokens, which a trigger without a condition compares with on a level never visited
(default: none set). The option `partyResists: () =>
DamageType[]` names the damage types halved for the party (its gear, section 7.4), asked at every hit on it (default:
none). `TrapState.held` is also true for a trigger whose `on` went off, until its `off`.

**Rolling furniture.** `sim.rolling(id)`: is this falling block's piece still rolling (see `fallingBlock`)? A host must
not let it be pushed then. The simulator moves the piece itself, so it needs somewhere to record that: the option
`placeFurniture: (id, cell) => void` is called in the middle of a step for every cell rolled, and `furnitureAt(id)` must
answer with that cell from then on. Without it the simulator remembers the cells itself, but `snapshot()` doesn't hold
them. A `roll` event with `push` means the party now stands on that cell: the host moves it there, without treating it
as a step.

**Detection.** `sim.look({ turn, player, facing })` is the automatic spotting roll for hidden traps. Call it after every
cell entry (a move, or arriving on the level) and after every turn in place, never after a wait, an interact or a
rebuild. Illusory walls are never hidden traps (`isHiddenTrap` is false for them even with a hand-edited `hidden`): only
touch, detect magic or links reveal them, so they never get `detected`. For each trap in placement order that is hidden,
unseen (`revealed` false), not `spent`, not `broken`, and covers the cell in front of the party (or, for a wall trap, is
in the party's cell with the party facing the wall it is mounted on, opposite its `facing`), it rolls 1d6 on the
simulator's `rng`; a roll up to `detectChance` (default 2; 0 never, 6 always, no rng used for those) sets `revealed` and
returns a `state` event with `detected: { ..., how: "passive" }` and the text "You spot a ...". Every call is a fresh
roll, and `look` doesn't advance anything. A hidden non-blade trap that goes off during `step` is revealed too: the
first event it emits carries `detected` with `how: "trigger"`. Blades are revealed when they swing, and also roll on
entry. Detect magic (`sim.detectMagic`, section 7.2) spots hidden magical traps with `how: "magic"`, ignoring
`detectChance`. `isVisibleToParty(o, state)` (exported from `src/traps/simulate.ts`) is the shared rule for whether to
draw an object: not hidden, or `revealed`. A host that runs its own simulation should apply the same rules, drawing a
hidden trap from the first `detected` (or blade swing) event for it.
