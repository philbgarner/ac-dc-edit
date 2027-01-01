[Documentation index](../DOCUMENTATION.md)

## 14 Known limitations

- **Monsters** don't summon, heal each other, run out of ammunition, lose heart as a group or open doors, and their
  spells have no area, and the `illusionMonster` trap still only logs text instead of spawning a monster (place a
  dormant monster released by a link for a real one, section 7.5). The party casts only from items; detect magic
  (`detectMagic()` or a Detect magic item) is the one built-in magic effect, and spell lists, charges and rest limits
  are the host's.
- **No multi-turn trap animations yet.** Every trap resolves within one turn and projectiles hit instantly; future
  multi-frame animations must step on the turn counter, not wall-clock time (section 7.5).
- **`flameWall` duration, `rotatingPuzzle` and door locks** are simulated as events and state only. They do not alter
  geometry in the preview.
- **Fluid and monsters.** Monsters wade through fluid unharmed (only the party drowns or burns). Water moves only on the
  level the party is on; a level it left freezes until it returns. Thin puddles left on flat ground stay (there is no
  evaporation).
- **Underwater view.** Its tint uses colours outside the level's palette; the palette check runs before it, so it
  doesn't mark them. The scene is drawn twice while part of the picture is under water. Clicks and hover ignore the sway
  (at most 2 pixels at 320x200). Drowning in a sea counts levels over the party's cell, the picture goes by the camera,
  so in a revealed pit the two can differ.
- **Lights.** Placed lights don't flicker, the party carries none, and they have no height: a cell's floor, walls and
  ceiling are lit alike. Trap particles and the sky stay at full brightness. Past Fog far a lit room is as dark as any
  other.
- **Pits** (a floor height byte of 0) cannot be authored yet.
- **Sky walls on uneven floors.** atomic-core measures the extra wall rows (section 4.6d) from the lower of the two
  floors at an edge, so beside a sunken floor they start lower: they add less height, and over an opening to a sunken
  room they hang down in front of it.
- **Sprite flip is an atlas-mirror fallback, not an engine flag yet.** atomic-core doesn't have a render-time `flipX` on
  the version this repo depends on, so idle sway (section 8) flips a billboard by baking a horizontally-mirrored copy of
  every placeholder/texture-pack sprite into the atlas (`<name>~flipX`) and swapping the layer tile (`setFlip` in
  `src/engine/liveLevel.ts`). This roughly doubles the sprite count in the atlas and isn't pixel-perfect for a flipped
  billboard's click target (the pick mesh isn't re-measured for the mirrored silhouette). atomic-core has a real `flipX`
  field (read every frame, pick mesh unaffected) built and working upstream, but unreleased; once it's tagged and this
  repo's `package.json` depends on it, `setFlip`'s body becomes a one-line `placement.flipX = flipped` and the atlas
  mirrors can be dropped.
- **Pausing doesn't freeze atomic-core's own animations.** `pause()` freezes everything the runtime animates itself
  (idle sway, lunges, item tosses; the preview also stops its screenshake), but atomic-core's renderer runs its own rAF
  loop with no pause hook on the version this repo depends on, so trap particle effects keep drifting while paused.
  Camera tweens and monster glides have normally finished by the time a pause takes effect (it waits for the resolving
  action). Follow-up for atomic-core: a `renderer.setPaused(on)` (or `setTimeScale(0)`) API. `LiveLevel.setFrozen`
  already calls `renderer.setPaused?.(on)` through a feature check, so it takes effect as soon as a release has it.
- **Music.** One piece plays at a time, and one music area of it. Its files are decoded whole, about 21 MB of memory for
  each minute of stereo. Under water only the music is muffled, not the sound effects
  (section 11.10).
- **ESLint** is configured for `.js`/`.jsx` only, so `npm run lint` does not check the TypeScript sources.
- **Sprite effects** apply to object placements only: atomic-core entities, wall / floor / ceiling decals and doors get
  none, and a slain monster is removed at once unless it has a death effect (section 5, "Death effects"). Soft glow,
  dissolve edges and the lit, fogged edges of outlines give off-palette pixels that the palette check flags; that is
  expected. Growing a billboard's quad for a glow or outline can draw it over a nearby wall face at grazing angles
  (billboards don't write depth). Outline after glow multiplies their sample counts: many glowing, outlined monsters in
  view can cost frame time.
- **Party death effect.** It needs the party sprite on screen (a Sprite and a camera offset). Waiting calls end early
  when the game is paused or after the effect's duration plus 1000 ms of running real time (a hidden tab stops animation
  frames; time paused doesn't count, the timer starts over on resume), with `partyremoved` reporting
  `interrupted: true`; a paused game with nothing waiting keeps the frozen effect. Up to 5 s long, it delays a host's
  `respawn()` by that long. Checkpoints save nothing of it (a dead party never saves one).
- **Death effects.** If a host's `monster` handler switches a monster from none to an effect, the corpse's hold on its
  cell starts only after the step that killed it, so a monster acting later in that step may already have stepped onto
  the cell (the corpse then animates under it); the other way round (effect → none) frees the cell at once. While a
  death plays its cell stays held for every turn, so quick input during a long (up to 5 s) death keeps it blocked for
  more turns; holds are never saved. Like the other effects they give off-palette pixels (fades, blends, fog) that the
  palette check flags. Slice, shatter and squash grow the quad while they play and may draw over a nearby wall face at
  grazing angles. Doors, decal-drawn monsters and furniture that isn't Destructible or is drawn on the floor, a wall or
  the ceiling have no death effect. A falling block's Dropped furniture has no Death effect editor (the host API or a
  hand-edited `furniture.deathEffect` sets one). Furniture whose effect is only added by a `furnituredestroyed` handler
  has its drops tossed out before the effect, not after. A falling-block piece destroyed and forgotten in the same step
  (its block dropped again) never animates. The furniture hold is taken after the step that destroyed the piece, so a
  monster acting later in that step may already stand on a falling-block piece's cell (the piece then animates without a
  hold). A kill whose `monster` handler moves the game to another level, restarts or restores before the runtime has
  started the death gets no `monsterremoved`.
- **Stored checkpoints and game updates.** A `CheckpointState` saved by a different game build throws on
  `restoreCheckpoint` when it no longer matches the levels (a level removed, a level resized, a smaller pack, different
  party ids). Objects removed since are forgotten; objects added since keep their fresh state.
