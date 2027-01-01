[Documentation index](../../DOCUMENTATION.md)

## 11.10 Sound

The runtime plays the sound effects that the designer chose in the Audio tab (section 4.9) by itself: you don't have to
listen for anything. A project without any is silent. Voices are still yours to play (`talk`, section 11.6a).

Browsers let a page make sound only after a click or a key press. The runtime starts its audio at the first one anywhere
on the page. A one-shot sound asked for before that is dropped, not kept for later; a loop (an ambient sound) starts
then. The sound pauses while the tab is hidden. `pause()` doesn't silence anything, so use `setMuted` if your menu
should be quiet. All of it goes through one `AudioContext`, and the game works without one, silently.

The runtime plays the levels' music too (**Music** below). With `sound: false` in the load options there are no effects
for the whole game, and with `music: false` no music, and they can't be switched on later. For a settings screen, load
with both on and use `setVolume` or `setMuted` (an example is in section 11.8b).

### `setVolume(channel, volume)`

The volume of `"effects"` (sound effects, broadcast sounds and `playSfx`) or `"music"`, 0 to 1; numbers outside that are
clamped. They begin at the `volume` and `musicVolume` load options. Another channel, or a volume that isn't a finite
number, throws a readable `Error`. It isn't saved in checkpoints: keep the player's choice yourself. With `music: false`
the music's volume does nothing.

### `setMuted(on)`

`true` silences both channels, `false` lets them be heard again at the volumes they had. Anything else throws.

### `playSfx(name)`

Play a sound at the effects volume, for your own menus and buttons: a sound of the project by its file name, a file
under `sfxBase`, or a URL. Resolves `true` once it plays, and `false` when it couldn't be played, which includes any
call before the page's first click or key and every call with `sound: false`. A sound that no event, object, line or
trap of the project uses isn't in the export zip, so put it under `sfxBase`. A name that isn't a non-empty string
throws.

```js
menuButton.onclick = () => { game.playSfx("click.ogg"); openMenu(); };
```

### `music`

*Payload:* `levelId, turn, cue, name, stems, area, areas, battle, restarted`

What music the party should hear. It fires on every level (also the first), after its `levelchange`, and then only when
something in it changes: after the `turn` that walks into or out of a music area, after the `encounter` that starts or
ends a fight, or once the running code is done after an `hp` or `tokenchange` that switches an area with a condition
(`when`, **Music** below). It fires with `music: false` too, and in a game without music. Subscribe with `load`'s `on`
option to get the first one.

- `cue`: the level's piece (an id in `game.bundle.music.cues`), or `null`: Silence, or no default. `name` is its name in
  the editor, `""` with no piece.
- `stems`: what the level plays of the piece, as ids of its `cue.stems` (arrangements are among them), or `null`: all
  of it, as it was made. undersong's `chooseStems(cue, stems)` gives the piece with only those.
- `areas`: every music area the party is in or whose condition holds, by name, the last one entered first. Their layers
  add up (**Music** below).
- `area`: the one on top, for a player that knows only one: the last one entered that the piece knows. With no piece,
  the last one entered. `null` = none.
- `battle`: a fight is on.
- `restarted`: the game went back (`restart()`, `respawn()` or a checkpoint). Start the music over if you like.

A room and an Area trigger can each be a music area. It goes by the party's cell alone: a trigger that is used up,
disarmed or off still counts. A room and a trigger entered in one step count as the room first. Nothing of it is in a
checkpoint, as it follows from where the party stands: after a restore the areas count as entered anew.

### Music

- Changes come on the beat, as made in undersong's studio; a fight's on the next bar. **Layers add up**: every
  area the party is in adds its own, and so does a fight. In a flute area that a bass area overlaps, both are heard. A
  piece made of whole loops switches instead: the last area entered plays, and a fight over any area.
- With `battleAlone` on a `MusicCue` a fight silences the areas' layers until it is over. A fight changes nothing in a
  piece without battle music.
- An area with a condition (`when` on a `MusicCue`: `{ area, hp }` or `{ area, tokens }`) is also on wherever the party
  is while that holds: `hp`, the party lives with at most this part of its max HP (0.01 to 0.99); `tokens`, any of these
  quest tokens holds (`tide=high`, as on doors). A tide's token stands still on the levels without that tide, but the
  music goes by the tide itself there, unless `setSea` has taken over the tide's level: then it goes by the token, which
  your game can set.
- A level can play only some of a piece's arrangements and stems (`stems` above). To a level that plays others of the
  same piece, the music goes on in time.
- The same piece carries on unbroken from level to level. Another one fades in over 2 seconds as the old one fades out;
  from silence, a piece starts at full volume.
- Going back carries on too, in the new state. A piece with a rule that has no end (`off`) starts over, as such a state
  can't be ended.
- **Under water** it is muffled: while the camera is below a flowing fluid (the `underwater` event, section 11.6a) a
  low-pass takes away what is above about 500 Hz, and the highs come back as the camera does. Sound effects aren't.
- It goes on while the game is paused and after the party's death.
- A part whose file can't be loaded is silent, with a line in the console. The files come from the zip, else from
  `sfxBase`.

**Playing your own.** With `music: false` nothing is loaded or played, and the event tells you what should be. Section
11.8a has a recipe. The pieces are in `game.bundle.music` (`ProjectMusic`: `cues`, each a `MusicCue` with the piece in
undersong's format as `cue`, its `credits`, its `battle` state, `battleAlone` and `when`; and `defaultCue`).
`game.soundUrl(stem.assetId)` is the file of a part.

**Credits.** Those of the pieces that the levels play are in `game.bundle.credits`, which a host must show.

### How sounds play

**`SfxDef`** is a sound with its settings. They belong to the assignment, not to the file, so one file can sound
different in two places:

```ts
interface SfxDef {
  sound: string;     // the file name; "" = silent (only on an object)
  volume?: number;   // 0..2, absent = 1
  pitch?: number;    // semitones, -24..24, absent = 0; like tape speed, higher is also shorter
  vary?: number;     // each play is up to this many semitones higher or lower, 0..12, absent = 0
  lowpass?: number;  // Hz, 100..20000: cuts what is above; absent = off
  highpass?: number; // Hz, 20..10000: cuts what is below; absent = off
  range?: number;    // cells at which it has faded to silence, 2..64, absent = 8; not on the party's own sounds
  loop?: true;       // only on Resting and Underwater
}
```

- `ProjectSfx` (`GameExport.sfx`) has one per event id, and `ObjectSounds` (an object's `props.sounds`) too, plus
  `ambient`. An object's own sound for an event replaces the project's, with its settings; a silent one plays nothing.
- **Distance.** A sound with a place gets softer in a straight line to its `range`, by the cell of its object. Walls
  don't muffle it, and there is no left or right. A one-shot's volume is set as it starts. The party's own sounds are
  always at full volume.
- **Ambient sounds** loop, and follow the party's distance as it walks. The 8 loudest play. They stop when the monster
  is dead, the NPC removed, the furniture destroyed or the light out.
- At most 24 one-shots play at once, and the same sound (same file, pitch and filters) started again within 30 ms
  plays once, at its loudest, so ten monsters stepping together aren't ten times as loud.
- **Restoring says nothing:** `restart()`, `restoreCheckpoint()`, `rebuild()` and arriving on a level make no sounds of
  their own.
- A sound from a URL on another site that forbids reading the file still plays, without its pitch and filters.

### Sound event ids

What makes each sound. "Place" is where it fades from ("party": always full volume), and "Object" whose `props.sounds`
can replace it.

| Id | When | Place | Object |
| --- | --- | --- | --- |
| `step` | A `turn` that ends one cell from where the party was | party | |
| `blocked` | `blocked` | party | |
| `stairs`, `fall` | `levelchange` with that `reason` | party | |
| `doorOpen`, `doorClose`, `doorLock`, `doorUnlock` | `door`, by its `change` | door | door |
| `doorLocked` | `doorlocked` | door | door |
| `switch` | A lever or wall button went off (`sim`, kind `trigger`) | it | it |
| `plate` | A pressure plate or tripwire went off (the same) | it | it |
| `trap` | A trap went off (`sim` with `fired`), unless it plays a broadcast's sound | it | it |
| `trapSpotted` | `trapdetected`, `how` `passive` or `magic` | party | |
| `trapDisarmed`, `trapDisarmFailed` | `trapdisarmed`, by its `success` | party | |
| `attackHit`, `attackMiss` | The party's blow | party | |
| `monsterHit`, `monsterMiss` | A monster's blow or shot at the party | monster | monster |
| `monsterHurt` | `monster`, still alive, but not by the party's blow | monster | monster |
| `monsterDie` | `monster` with `dead` | monster | monster |
| `monsterAlert`, `monsterStep` | `monsteralert`, `monstermove` | monster | monster |
| `monsterCast` | `monstercast`, `phase` `cast` | monster | monster |
| `npcStep` | `npcmove` | NPC | NPC |
| `partyHurt` | `damage` that the party survives, but not a monster's blow | party | |
| `partyDie` | `death` | party | |
| `fightStart` | `encounter`, `state` `start` | party | |
| `furnitureHit`, `furnitureBreak` | Destructible furniture hit (`sim`), `furnituredestroyed` | it | it |
| `furnitureRoll` | `furnituremove`, each cell it rolls | it | |
| `lightOn`, `lightOff` | `light` | it | it |
| `lootOpen` | `loot` | it | it |
| `coinPickup`, `itemPickup` | `inventory`, `reason` `pickup`: only coins, or anything else | party | |
| `itemDrop`, `itemUse`, `itemEquip`, `itemThrow` | `inventory` with that `reason` | party | |
| `spellCast` | `spellcast` | party | |
| `signRead` | A Sign was read (`broadcast` on `sign`) | sign | sign |
| `checkpoint` | `checkpoint` | party | it |
| `resting` | From the `rest` event's `start` to its `end` | party | rest point |
| `underwater` | From `underwater` with `under: true` to `false` | party | |

A blow is one sound: the hit isn't also `monsterHurt` or `partyHurt`. One that kills makes two, the hit and the death.
The traps with a `trap` sound are `darts`, `spikes`, `gas`, `fallingBlock`, `pit`, `slide`, `axeBlade`, `serratedDisc`,
`flameWall`, `statueProjectile`, `flash`, `spray`, `needle`, `glyph`, `illusionMonster`, `alarm` and `teleport`.
