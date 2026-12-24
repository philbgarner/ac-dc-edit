[Documentation index](../../DOCUMENTATION.md)

## 11.5c Game methods: checkpoints

### `getLastCheckpoint()`

The last checkpoint taken (or restored) as a `CheckpointState`, or `null` before any and after `restart()`. A deep copy
of plain, versioned JSON: safe to `JSON.stringify` and store (e.g. in localStorage); changing it changes nothing. See
"Checkpoints" below.

### `restoreCheckpoint(state?)`

Put the game back as a checkpoint saved it: `state` (one the host stored), else the last one. Returns a promise.
Validated first, with nothing changed on a throw: it throws a readable `Error` when there is no checkpoint ("no
checkpoint to restore"), when `state` is malformed, when its `version` is 1 ("checkpoint version 1 is from before the
single-party combat and can't be restored (start again or use a newer save)") (a version 2 save loads, with no fluid) or
newer than this runtime ("checkpoint version N is newer than this runtime supports"), or when it doesn't match this game
(an unknown level, a cell out of bounds, a resized level, a malformed party, a pack slot beyond this pack's size, a bad
token value).

Data saved for an object the level no longer has (deleted in the editor since the save, or dropped by loading the
export, such as the old `releaseMonster`) is forgotten, not an error: its state, pending firings, gate inputs, pushed
position, door state, remembered position, tint, effects, death effect and gas cloud. Calling `getLastCheckpoint()`
right after returns the stored save unchanged, deleted ids included; the next checkpoint taken is clean. Then it ends
any fight (`encounter` end, `combat_over` reason `"checkpoint"`), restores everything, fires `levelchange` with
`reason: "checkpoint"` at the saved position and facing, and always fires `inventory` with `reason: "checkpoint"`.

The restored state becomes the last checkpoint, so a later death goes back to it. It doesn't fire the checkpoint again
on arrival. It waits for a running action to finish before restoring (after the validation above), so calling it from a
`death` handler is fine; it then restores the checkpoint that was last when it was called (not one that action saved),
and queued input is dropped so the restore goes next. A playing party death effect (section 5) is waited for in the same
way, after the validation: a bad state still throws at once, and a paused game skips the wait. Once validated, ends a
rest in progress (`rest` event, reason `"reset"`); rest point uses spent come back as saved.

### `respawn()`

The host's "try again": restores the last checkpoint like `restoreCheckpoint()`, or, when there is none, restarts like
`restart()`. Returns a promise of `"checkpoint"` or `"restart"` (type `RespawnResult`). Works whether or not the party
is dead, and is safe to call straight from a `death` handler: it first waits for a running action to finish (dropping
queued input), then chooses between the two, so a restart never runs under the killing action. Restored HP is exactly
the saved HP (call `setHp` afterwards to top up). The random number state comes back with a checkpoint, so skill checks
(disarm, detect, saves, to-hit) replay with the same rolls.

It waits for a playing party death effect to end before rebuilding (so a handler of `death` that calls `respawn()`
straight away sees a delay of up to the effect's duration; projects without one are unchanged), and a second call while
one is pending returns the same promise (one rebuild). It rejects on a destroyed session (also during that wait), and
with whatever the two calls throw (a checkpoint that no longer matches the game, a missing start level).

### Notes

**Checkpoints.** A Checkpoint object (6.3) saves the game when the party comes within its range in sight. The
`checkpoint` event says it happened, and `getLastCheckpoint()` returns the save, a `CheckpointState` (exported type,
`CHECKPOINT_VERSION` = 6; a version 5 save still loads with no saved sea, a version 4 save also with no gas clouds, a
version 3 save also with no ambush copies and no rest point uses spent, and a version 2 save also with every level dry;
a version 1 save, from before the party was one HP pool, is rejected with a readable error):

```ts
interface CheckpointState {
  version: number;                                   // 6
  checkpoint: { id: string; levelId: string; name: string };
  at: { levelId: string; x: number; z: number; facing: 0 | 1 | 2 | 3 }; // where the party stood when it fired
  turn: number;
  rng: number | null;                                // the session rng's state (null when the host passed its own rng)
  party: { hp: number; maxHp: number; stats: Record<string, number> }; // the party's HP pool and stats (PartySnapshot)
  pack: { entries: InventoryEntry[]; coinSeq: number }; // entries keep `equipped`
  tokens: Record<string, string | number | boolean>;
  inside: string[];                                  // checkpoints in range then, so a restore doesn't fire again
  levels: Record<string, {                           // every visited level
    sim: unknown;                                    // the level's Simulator.snapshot() (section 7); includes which lights are lit (an older save has none: lit as authored)
    moved: [id: string, x: number, z: number][];     // pushed furniture
    doors: [id: string, open: boolean, locked: boolean][];
    explored: string | null;                         // minimap fog, one byte per cell, base64
    seen: unknown;                                   // minimap's remembered monsters (encoded Map)
    palette?: string[];                              // the level's colour palette, only when the host set one (setPalette)
    effects?: [target: string, stack: SpriteEffect[]][]; // effect stacks the host set (setEffects...), only when there are any; an older save restores with none
    tints?: [target: string, colour: string, strength?: number][]; // tints the host set (setTint; billboards and decals alike), only when there are any; an older save restores with none; invalid entries are dropped on restore
    deathEffects?: [id: string, effect: DeathEffect | { type: "none" }][]; // death effects the host set (setDeathEffect) by monster, furniture, piece or falling block id, only when there are any; an older save restores with none; entries that don't clean are dropped on restore
    fluid?: FluidSave;                               // the level's fluid (version 3), only when it holds any, or has a sea or a setSea override
    rests?: [id: string, used: number][];            // rest point uses spent (version 4), only when there are any; entries for a rest point no longer on the level, or not a whole number from 1, are dropped on restore
    gas?: GasSave;                                   // the level's gas clouds (version 5), only when a cloud hangs; never fails a restore: dropped when malformed or the level was resized, a cloud whose gas trap is no longer on the level is dropped, and so is gas on a cell that is solid now
  }>;
}

interface GasSave {                                  // exported type, like GasSaveCloud
  clouds: ({ id: string; turnsLeft: number } | null)[]; // GasSaveCloud slots (at most 15): slot k is cell value k + 1, id = the gas trap, turnsLeft 1..99; null = a free slot
  cells: string;                                     // base64: one byte per cell (row-major): 0 = clear, k = clouds[k - 1]
  mass: string;                                      // base64: one little-endian float32 per cell, the gas mass (1 = a full cell; exact)
  acc?: [number, number];                            // the gas field's unspent sim time [levelling, fast] (so a restore continues identically); absent = [0, 0]
}

interface FluidSave {                                // exported type
  types: string[];                                   // index 0 = dry (""), index k = the fluid type id of cell value k
  cells: string;                                     // base64: one byte per cell (row-major), an index into types
  mass: string;                                      // base64: one little-endian float32 per cell, the depth in floor steps (exact)
  sources?: unknown[];                               // deprecated, written as [], ignored
  drowns: [type: string, dice: string, sourceId: string][]; // drowning dice per fluid type ("" = doesn't drown) and the source that set them ("fluid" = the host)
  settled?: boolean;                                 // the water had come to rest
  acc?: [number, number];                            // the fluid sim's unspent time (so a restore continues identically)
  sea?: { type: string; surface: number; levelsPerTurn: number; drowns: string; sourceId: string; falling: boolean }; // the sea as it stands (version 6), surface in levels (7 per floor step); its cells are saved dry
  seaHost?: { type: string; surface: number; levelsPerTurn: number; drowns: string; sourceId: string } | null; // the host's setSea (version 6); null = held off, absent = no override
  seaSeen?: true;                                    // its sea was shown or set moving (version 6): a restore carries on from `sea` instead of arriving full
}
```

- **What it covers.** Every visited level's traps and triggers (including revealed hidden traps and snapped tripwires),
  loot, floor items, monsters, signs, pending timers and link delays, doors and pushed furniture, plus the minimap fog
  and remembered monsters, colour palettes the host set with `setPalette` (a restore puts back exactly those; other
  levels use their exported palette; an older save without them restores the exported palettes), sprite effect stacks
  the host set (an older save restores with the authored stacks; bad entries in a stored save are dropped, not
  rejected), each level's fluid (exact depths and drowning dice, so the water continues exactly as it would have; a
  malformed `fluid` is rejected with a message naming the level; a version 2 save restores every level dry), its sea and
  the host's `setSea` (version 6; on an older save a level whose Sea object is on gets its sea when it is built), each
  level's gas clouds (version 5; exact masses and turns left, so the clouds continue exactly; never fatal: malformed or
  resized-level gas, a cloud whose gas trap is gone and gas on a cell now solid are dropped; an older save restores with
  none), the party, pack, quest tokens, turn counter and random number state. Objects deleted from the level since the
  save are forgotten (see `restoreCheckpoint`, section 11.5): nothing of theirs comes back or fires. Water a deleted
  Water source poured stays, with its drowning dice; items already spilled or dropped from a deleted chest, furniture or
  placed Item stay on the floor; quest tokens a deleted object set stay. Configuration isn't saved: graphics, play mode,
  tick length, hidden-trap drawing, keys. A few KB per visited level (a wet 64×64 level adds about 22 KB of base64
  depths plus 5 KB of cell types; dry levels add nothing).
- **Restore.** The party is put back on the cell and facing it had when the checkpoint fired. Because the random number
  state comes back too, the same actions give the same rolls: re-opening a chest or replaying a fight after a restore
  doesn't re-roll it.
- **When.** Only after an action has settled, never during a fight or while the party is dead (see section 7,
  "Checkpoints"). Resting at a rest point never saves one.
- **Rest points and ambush copies.** Rest point uses spent are saved per level (`rests`). Ambush copies
  (`<templateId>~spawn<n>`, section 7.5) are in the level's simulator snapshot like any monster, dead ones too, and come
  back where they stood; a copy whose template has been deleted since is dropped, as are remembered copies of it in
  `seen`. A rest in progress isn't saved: a restore ends it (`rest` event, reason `"reset"`).
- **NPCs.** No version bump: each NPC's position and the dialogue lines it has played are the `npcs` map inside its
  level's simulator snapshot. A save without it (older) restores NPCs on their placed cells with nothing played; an
  older version-4 runtime ignores the key. A checkpoint from a level whose NPC (or monster) has since been deleted
  restores with it forgotten. An open talk isn't saved: a restore closes it (`talkend`, reason `"checkpoint"`).
- **Death and respawn.** The flow is the `death` event, then `respawn()`. Everything under "What it covers" comes back,
  and the party stands on the cell and facing recorded when the checkpoint fired (not the checkpoint object's own
  Facing). HP is the saved HP: a checkpoint taken at low HP puts the party back low, maybe next to what killed it, so
  call `setHp` afterwards if the game wants to top up. With no checkpoint yet, `respawn()` restarts instead (fresh
  traps, items, pack, tokens, turn 0); there is no auto-save at level start. `lastCheckpoint` stays set after a restore,
  so repeated deaths return to the same checkpoint until a new one is taken. Listen for `levelchange` (`reason`
  `"checkpoint"` or `"restart"`), `inventory` and, for a checkpoint, `tokenchange`. The same actions replay with the
  same rolls, skill checks included. A host revive (`setHp`) never saves a checkpoint.
- **Stored saves.** `restoreCheckpoint(JSON.parse(saved))` checks the save against the loaded game; a save from an older
  build whose levels have changed since throws (see the recipe in 11.8).
