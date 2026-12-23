[Documentation index](../../DOCUMENTATION.md)

## 8b Preview: camera, sprites, numbers and debugger

- **Camera offset.** The `cameraOffsetX/Y/Z` graphics settings move the first-person camera (see the Graphics panel).
  Billboards still face by yaw. Fog and lighting stay centred on the party, not the camera. Click and hover rays follow
  the real camera, but the click range is still counted from the party's cell. The minimap is unchanged. The attack
  lunge ("never closer than 0.3 cell to the camera") and the item toss ("from just in front of the camera") assume the
  default position and may look off with a large offset. It is configuration, so checkpoints don't save it. Values are
  clamped when the renderer options are built (`firstPersonView`), and a non-finite value (for example `NaN` from a host
  override) counts as 0.
- **Party sprite.** The player start's **Sprite** (section 5) is drawn by `createLiveLevel`'s `partySprite` option as a
  runtime-only placement (id `party:sprite`, never in `level.objects`, so the placed player start itself is still not
  drawn in play). Its cell and offsets are getters over `renderer.getCameraPosition()` (atomic-core 1.0.24), which
  atomic-core reads in its own frame right after moving the camera, so the sprite stays exactly on the camera's tweened
  position (its move and turn tweens differ from the object glide). The hide rule (`partySpriteVisible` in
  `src/model/partySprite.ts`) uses the live level's camera offset, so a level built at the default offset never creates
  the placement. Its pick plane is click-through. The party's death effect runs on it through the death driver
  (`createDeathDriver` with its `keep` option, so the finished effect stays on the placement at full progress until a
  revive takes it off): `LiveLevel.playPartyDeath(effect, onDone)` (false at once when no sprite is drawn),
  `cancelPartyDeath()` and `hidePartySprite()` (a rebuilt level that stays dead); `setPartyLook` and the hit flash are
  ignored while it plays or the sprite is hidden. The session sets its look with `LiveLevel.setPartyLook(state, before)`
  on every level build and once after each batch of HP changes, and calls `LiveLevel.flashParty()` when a `damage` event
  costs a character HP. The blink runs on the freezable animation clock and stops with `destroy()`.
- **Floating numbers.** When a monster, a piece of furniture or the party takes damage or is healed, a number floats up
  above it (about 0.9 s, rising up to about 0.6 cell and fading from fully opaque; the glyph tops stay under the
  ceiling, so above a tall sprite the number rises through its upper body, and the glyphs are nudged towards the camera
  so they draw in front of it; the colours are the Gameplay panel's, unless **Floating numbers** is off). They are
  billboard placements in the 3D scene, one per character, textured from the built-in `ascii/NNN` glyph atlas (CP437),
  tinted, emissive and click-through; fog still applies. They are runtime-only (never in `level.objects`), run on the
  animation clock (so `pause()` and the debugger's freeze stop them mid-air) and are cleared when the level is rebuilt
  or the session ends. Where they come from, one number per hit or miss: a party swing (the amount on the monster, or a
  grey "Miss"), a monster swing at the party (a "Miss", or the amount from the `damage` event), a `damage` event (traps
  and monster blows: ONE number above the party sprite, the HP actually lost; 0 shows a grey "0"), a `monster` event (a
  trap, poison tick, thrown poison, or a party hit: the amount on the monster), furniture damage (traps, monsters
  smashing it, click damage and `applyDamage`: the amount on the piece, shown even when the blow destroys it) and
  healing (`useItem`: the HP actually gained, in the heal colour above the party sprite; nothing when no HP was gained).
  The debugger's patches, `setHp` and `setStat` show nothing. The party's numbers only show when the party sprite is
  drawn (a camera offset that puts the eye away from the party, see "Camera offset"); with the plain first-person view
  they are skipped. Several numbers on one target in a turn start 150 ms after each other, rising from the same spot. A
  number follows its target while the target exists, and when it is removed (a monster at the end of its death effect)
  it finishes rising where it was. `showFloatingText` (section 11.5) draws one on demand.
- **Tint.** Billboards draw their tint (section 5, "Tint") before their effect stacks; the party sprite draws the player
  start's. Surface decals carry a tint per face (`DecalFace.tint` / `tintStrength`, merged from the authored tint and a
  runtime `setTint`); atomic-core v1.0.29's atlas shader applies it before lighting and fog, and a `setTint` on a decal
  redraws the decal layers (not per frame). A pressure plate's look follows its held state (the `pressurePlate` row of
  the trap table): precedence is a host `setTint`, then the plate's state tint, then the authored tint.
- **Sprite effects.** Billboards draw their effect stacks (section 5); the party sprite draws the player start's.
  Flicker, wobble, glow pulse and dissolve play run on the preview's animation clock, so pause and the debugger's freeze
  stop them mid-pose. The debugger's prop overlay can override `effects`; it applies after **Rebuild**, like other
  visual props.
- **Death effects.** A slain monster's death effect (section 5) plays on the same freezable animation clock
  (`LiveLevel.playDeath(id, effect, onDone, opts?)`; `cancelDeath(id)` stops one without `onDone`; destroyed furniture
  passes `{ keep: true }`, so the object isn't removed at the end: the effect comes off and `onDone` draws its debris or
  removes it), so pause and the freeze stop it mid-way; it finishes after unpausing. The debugger's prop overlay can
  override `deathEffect` (a visual prop, so it marks **Rebuild** as pending).
- **Idle sway.** A monster (`sway` prop, default on), or a decoration with `sway` switched on, shuffles its billboard
  sideways *on screen* in small pixel hops — hold, hop ≈1/16 of the sprite's width, repeat `swayHops` times (default 4),
  mirror at once, hop back — while it's idle, always facing the way it's currently moving (`src/engine/idleSway.ts`'s
  `swayAt`, driven by a rAF loop in `src/engine/liveLevel.ts`). "Sideways" is relative to the camera
  (`screenRight(yaw)`), so turning the camera keeps the shuffle sideways on screen, and it stays smooth through a camera
  turn tween. Gliding to a neighbouring cell pauses the shuffle and faces the on-screen direction of travel instead
  (straight toward/away from the camera keeps the current facing); it resumes afterwards from where it paused, not from
  the start of a new cycle. This is purely cosmetic — the simulator, blocking and click targets never change — and only
  runs in the preview/runtime (`mode === "preview"`), never the editor's edit-mode views. Items, loot and doors never
  sway, and a plain decoration doesn't either unless its own `sway` is turned on.
- **Attack lunge.** Every time an adjacent monster swings at the party — hit or miss, on its own turn, not merely for
  being "engaged" — its billboard jabs toward the player's cell and back over about a quarter of a second, then resumes
  its idle shuffle (`liveLevel.ts`'s `lungeAttack`, hooked up in `createSession`'s `settle()` off the matching
  `combat`/`damage` sim event; announced to hosts by the `monsterattack` event). It composes with idle sway rather than
  resetting it: the shuffle's own clock keeps ticking underneath and picks back up where it left off once the lunge
  ends. A monster with an `attackSprite` prop (an atlas name; blank, or a name the atlas lacks, keeps the lunge above)
  plays a fixed 400 ms sequence instead: its attack frame shows at once, it rushes toward the party (a real move along
  the monster-to-party line, up to 0.7 cell, never closer than 0.3 cell to the camera) in 110 ms and back in 170 ms,
  holds the attack frame 120 ms, then returns to its idle look and shuffle. It runs on the freezable animation clock, so
  the debugger freeze / `pause()` stops it mid-pose. It is visual-only and announced by the `monsterattack` event
  (section 11). A monster smashing furniture (section 7.5) plays the same lunge or sequence toward the furniture's cell
  instead of the party (`lungeAttack(id, toward)`), with no `monsterattack` event.
- **Debugger.** A pane docked beside the game (`src/components/preview/`): pause, inspect, tweak and continue. Open it
  with the **Debug** button by "Exit preview", with `` ` ``, or by pausing (P). Its four dock buttons put it left,
  right, top or bottom; drag the splitter to resize it (220 px up to 60% of the window). Dock, size, open state and
  which sections are expanded are saved in localStorage (`Roguelike.previewDebug`). The game stage scales by the largest
  integer factor that fits the space left beside it.
  - **Pause** (P) freezes the game: no turns pass (the realtime clock stops), the idle sway, attack lunges, item tosses
    and screenshake stop mid-pose, and "PAUSED · T*n*" shows on the HUD. An action already resolving finishes first
    ("Pausing…"). atomic-core's own trap particles keep drifting (section 14). **Step** (N) runs one turn (a wait; in
    realtime/auto, one idle tick) and stays paused; while paused the movement keys step one action each, so you can walk
    frame by frame. Clicking a billboard while paused selects it (`inspect`, `reason: "click"`); a door click fires the
    same event with the door's id, which the debugger doesn't select. A paused click never interacts.
  - **Controls:** pause/step, Restart, Rebuild (redraws the level after visual prop edits; highlighted when one is
    pending), the hidden-traps toggle, and this preview's play mode and tick length.
  - **Session:** level, turn, mode, combat, the initiative order (click a monster to select it), and the player's
    x/z/facing (editing them teleports).
  - **Party:** the one HP pool (HP and maxHp), the melee stats (`ac`, `attackBonus`, `damageDice`, `damageDie`,
    `damageBonus`; "default" when unset), any other stats, an "add stat" box and Full heal. A **Gear** row shows the
    melee type, resisted types and bonuses of the party's gear. Each edit goes through
    `setHp` / `setStat`.
  - **Entities:** every monster, trap, loot container and floor item on the level with state chips (HP, engaged,
    poisoned, charmed, dead, armed, spent, open, locked), filterable. **Faced** selects what's in the cell you face. A
    logic gate shows its output (a checkbox, set silently) and its inputs (`name: on/off (until turn T)`).
  - **Selected:** runtime state you can change (a monster's HP, maxHp, dead, hostile, alerted, engaged, charmed, cell,
    and poisoned count, with **Re-roll** for fresh HP from its hit dice, since editing `hitDice` doesn't re-roll; a
    trap's enabled, spent, on, open, activations, armed-at turn and puzzle position; a door's open and locked; loot is
    read-only), its **authored props**, and actions: Fire, Kill, Heal, Go to it (teleports next to it, facing it) and
    Show in editor (exits with it selected).
  - **Authored props are session-only.** The preview plays copies of the levels (`propOverlay.ts`), so a prop edit
    applies to this preview only: gameplay props (AC, damage, speed, sight, ...) take effect on the next turn, and
    visual ones (sprite, display, sway, ...) after **Rebuild**. A changed field is marked ●, with ⤒ **Save to project**
    (one undoable editor step, `store.updateObjectPropsOn`, on whichever level the object is) and ↺ **Revert**; **Save
    all** / **Revert all** do every changed prop of the object. Edits survive Restart and stairs for the rest of the
    preview, and are dropped on exit unless saved.
  - **Event log:** the last 500 log lines stamped with their turn, filterable by kind and text, optionally with every
    raw `sim` event. Clicking a line from an object selects it. **Tokens:** the quest token dictionary, one row per
    token with an editable value (parsed like a setter's Value) and a delete button, plus an add row; edits go through
    `setToken` and so log a `quest` broadcast. **Inventory:** the pack, one row per entry (slot, side, name or gp, kind)
    with **Use** (**Equip** / **Take off** for weapons and worn items, whose names get `(E)` while in use), **Throw**
    (enabled when the catalogue item has Thrown set: `throwItem` at the faced monster) and **Drop** (each passes a turn,
    so they're off while paused; refusals show as an error line), and free / total slots in the title. The HUD also
    shows the pack in two columns (click a line to use it, or to throw it at the faced monster when the item has Thrown
    and nothing to drink (no Heal or Detect magic), refusals such as "no target" or "already charmed" going to the info
    line; right-click to drop it), and clicking a reachable floor item picks it up without passing a turn. **Channels:**
    the level's broadcast/receiver and monster channels, each with Send, plus a free-text channel.
- **Screenshake.** `PreviewMode.tsx` jitters the stage's own CSS transform for a few frames on every `damage` session
  event (a miss doesn't fire one), sized by the hardest single strike: 1–9 damage scales from a light tap to a firm
  jolt, and 10+ in one strike (or a lethal hit) gives a strong shake (`shakeFor` in `src/components/preview/shake.ts`).
  It's a reference a host can copy — see §11.8.
