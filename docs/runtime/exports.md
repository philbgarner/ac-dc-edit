[Documentation index](../../DOCUMENTATION.md)

## 11.7 Library exports

`window.Roguelike` (or the ES module's named exports) contains the table below. Removed with the combat menu and the
per-character party: `COMBAT_ACTIONS`, `COMBAT_SIDES`, `COMBOS`, `PASSIVES`, `COMBAT_CHANNEL`, `resolveSideCharacters`,
`sideCharacter`, `splitDamage`, `DEFAULT_CHARACTER_ID`, and the types `CombatActionDef`, `CombatActionId`,
`CombatDamageType`, `CombatSide`, `CombatSideOption`, `CombatSidesOption`, `ComboDef`, `ComboId`, `PassiveDef`,
`PassiveId`, `CombatActionEvent`, `CombatMenu`, `CombatOption`, `PassiveState`, `PartyActionResult`, `CharacterDef`,
`CharacterState`, `CharacterSnapshot`, `DamageHit` and `DamageOptions`.

| Export | Meaning |
| --- | --- |
| `load(source, options)` | Start a game (section 11.3). |
| `parseGameExport(data)` | Validate a parsed export object and fill in defaults. Throws a readable `Error` for a non-export, or a version that's too old (below 2) or too new (above 3). Version 2 exports still load: their wall objects (wall footprint or Display as wall) are flipped on a copy (`facing` + 2 mod 4, `flipWallFacing` in `src/model/serialize.ts`) and the result reports the current version, so a parsed bundle is never flipped twice. Nothing reads the baked `objectPlacements`, so v2 files need no re-export. `load` calls it for you. |
| `ACTIONS` | The action names accepted by `act()`, in order: `moveForward`, `moveBackward`, `strafeLeft`, `strafeRight`, `turnLeft`, `turnRight`, `interact`, `wait` (the old `attack`, `combat1`–`combat6`, `combatMenu` and `combatCancel` are gone). |
| `DEFAULT_KEYS` | The built-in key map: `{ action: KeyboardEvent.code[] }`. |
| `COMBAT_STAT_DEFAULTS` | `{ ac: 9, attackBonus: 0, damageDice: 1, damageDie: 6, damageBonus: 0 }`, the melee stats used when the party's stats don't have them (section 11.4). |
| `DAMAGE_TYPES` | The damage types, in order: `piercing`, `slashing`, `bludgeoning`, `poison`, `fire`, `cold`, `acid`, `lightning`, `magic`, `drowning`. |
| `PLAY_MODES` | `["auto", "realtime", "turnBased"]`, the values `mode`/`setMode` accept. |
| `MINIMAP_SIZE` | `32`, the minimap's width and height in pixels (section 11.5). |
| `MINIMAP_COLORS` | The default minimap colours, a frozen `MinimapColors` record of hex strings. Pass it to `getMinimap` to reset the palette. `MinimapColors` is also exported as a type. |
| `DEFAULT_PLAY_MODE` | `"auto"`, the mode when neither the options nor the export set one. |
| `SIGN_CHANNEL` | `"sign"`, the reserved broadcast channel Sign reads are sent on (section 11.6). |
| `QUEST_CHANNEL` | `"quest"`, the reserved broadcast channel quest token changes are sent on (section 11.6). |
| `QUALITIES` | The six item qualities, worst first, each `{ id, word, symbol, multiplier, bonus }` (section 7.4). |
| `qualityWeights(depth)` | The six quality chances (percent, `QUALITIES` order) at a level depth. |
| `itemDisplayName({ baseName, article?, quality? })` | Builds an item's full name the runtime's way, e.g. `itemDisplayName({ baseName: "ceramic vase", quality: "masterful" })` is `"a masterful ☼ceramic vase☼"`. |
| `coinSprite(gp)` | The item-sheet sprite name for a pile of `gp` coins (section 7.4), e.g. `coinSprite(50)` is `"items/0030 few gold coins"`. For the project's own coin sprites pass the export's `coins` too: `coinSprite(50, bundle.coins)`. Coins in the pack and on the floor already carry theirs as `sprite`. |
| `CHECKPOINT_VERSION` | `6`, the `CheckpointState.version` this runtime writes (and the newest it reads; 5 still loads, without a saved sea; 4 also without gas clouds; 3 also without ambush copies or rest point uses, and 2 also without fluid). |
| `startingTokens(levels)` | The starting quest tokens (a validated copy) from the first player start in a list of levels, else `{}`. `load` uses it for the `tokens` default; `levels` are `Level`s such as `bundle.levels[i].Roguelike`-decoded ones, so most hosts never need it. |
| `WIDTH` / `HEIGHT` | `320` / `200`, the native resolution. |
| `CANVAS_CLASS` | `"sb-runtime-canvas"`, the class on the runtime's own canvas. |

TypeScript users also get the types `AudioChannel` (`"effects" | "music"`), `SfxDef`, `SfxEventId`, `ProjectSfx`,
`ObjectSounds`, `ProjectMusic`, `MusicCue`, `MusicCondition` and `MusicEvent` (the `music` payload; section 11.10),
`DoorEvent` and
`DoorLockedEvent` (the `door` and `doorlocked` payloads), `BlockedEvent`, `BlockedBy`, `Game`, `LoadOptions`, `Session`,
`SessionEvents`, `SessionState`, `Action`, `KeyMap`, `Location`, `TravelReason`, `DungeonHandle` (re-exported from
atomic-core), `PartyState` (`{ hp, maxHp, down, stats }`), `HpChange`, `StatChange`, `TokenValue`
(`string | number | boolean`), `TokenOp` (`"set" | "clear" | "increment" | "decrement"`), `TokenChange`
(`{ key, value, prev, op, sourceId? }`), `SimEvent`, `SimEventKind`, `LootFound`, `ItemFound`, `FloorItem`,
`HoverTarget` (what `hoverAt` returns: `HoverItem` or a `HoverObject`, the union of `HoverSign`, `HoverDoor`,
`HoverLever`, `HoverButton`, `HoverTripwire`, `HoverTrap`, `HoverMonster`, `HoverNpc` (`what: "npc"`, `canTalk`: talking
now would play a line), `HoverStairs`, `HoverLoot` and `HoverDecoration`, which share `HoverObjectBase`), `ItemDef`,
`ItemKind`, `ItemUse`, `ItemThrown` (`{ effect: "poison" | "charm"; text? }`), `ItemGear` (`ItemDef.gear`, section 3b),
`ItemSpell` (`ItemDef.spell`), `CastResult`, `SpellResult`, `SpellHit`, `SpellTarget`, `CellMark` (what `markCells`
takes), `LightInfo` (one entry of `getLights()`), `GearTotals` (what `getGear` returns), `QualityId`, `QualityDef`,
`ItemNameParts`, the pack's `InventoryEntry`, `InventoryOptions`, `UseResult`, `ThrowResult` (what `throwItem` resolves)
and `DropResult`, `DamageType` (one of `DAMAGE_TYPES`), `DoorOp`, `CombatRoll`, `MonsterCast`, `MonsterState`,
`PlayMode`, `InitiativeOptions`, `InitiativeEntity`, `InitiativeEntry`, `EncounterEvent` (the `encounter` event
payload), `RestEvent` (the `rest` event payload) with `RestPhase`, `RestStopReason`, `RestRefusal` and `RestAmbusher`,
`TalkEvent` (the `talk` event payload) with `TalkView`, `TalkChoiceView`, `TalkVia` and `TalkEndReason`, `DialogueFlow`,
`DialogueLine`, `DialogueChoice`, `DialogueChoiceToken`, `DialogueBranch`, `DialogueConditionNode` and
`DialogueCompareOp` (an NPC's `props.dialogue`, section 3), `PartyRemovedEvent` (the `partyremoved` event payload),
`FurnitureMoveEvent` (the `furnituremove` event payload) with `RollStop`, `LogLine` (the `log` event payload),
`CombatInitiativeData`, `CombatOverData`, `CombatOverMonster`, `CombatOverReason`, `RespawnResult`
(`"checkpoint" | "restart"`, what `respawn()` resolves), `GameExport` and `RoguelikeLevelExt`, the checkpoint types
`CheckpointState`, `CheckpointLevelState`, `CheckpointEvent` (the `checkpoint` payload), `FluidSave`
(`CheckpointLevelState.fluid`), `GasSave` and `GasSaveCloud` (`CheckpointLevelState.gas`), the fluid types `FluidAt`
(`{ type, depth, level }`, what `getFluidAt` returns and `fluidchange.party`), `FluidChangeReason`
(`"sea" | "flood" | "drain" | "flow" | "host"`), `AddFluidOptions` (`{ radius?, drowns? }`), `SeaInfo` (what `getSea`
returns), `SeaInput` (what `setSea` takes), `TideInfo` (what `getTide` returns) and `TidePhase`
(`"low" | "rising" | "high" | "falling"`), `SkillCheck` and `SkillCheckKind` (the `skillcheck` payload and its `check`
values), `DisarmResult`, `DisarmOptions`, `DisarmableTrap`, `ApplyDamageResult`, `DealDamageOptions`,
`DealDamageResult`, `HealOptions`, `HealResult`, `DetectMagicOptions` (`{ radius? }`), `DetectMagicResult`,
`MagicFound`, `PartySnapshot` (`CheckpointState.party`: `{ hp, maxHp, stats }`) and `PackSnapshot`, and for debugging
tools `SessionSnapshot` (`inspect()`), `MonsterSnapshot`, `TrapSnapshot`, `GateSnapshot` (`TrapSnapshot.gate`),
`LootSnapshot`, `FurnitureSnapshot`, `InspectReason`, `MonsterPatch`, `ObjectPatch`, `TrapState`, `TrapStatePatch`,
`LootState`, `LootStatePatch`, `FurnitureState` and `FurnitureStatePatch`, and `IllusionLook` (`"wall"
| "barrier" | "open"`, the `look` on `SimEvent.illusion`), `LinkEvent` (`"any" | "enter" | "leave" | "interact" |
"tamper" | "on" | "off"`, `Link.event`), `TriggerEvent` (a `LinkEvent` other than `"any"`, `SimEvent.event`), and the
sprite effect types `SpriteEffect` (`{ id, type, enabled, params }`), `SpriteEffectType` (`"outline" | "flicker" |
"wobble" | "glow" | "dissolve"`) and `SpriteEffectInput` (`{ type, id?, enabled?, params? }`, what `setEffects` /
`addEffect` take), and the death effect types `DeathEffect` (`{ type, durationMs, params }`, what `getDeathEffect`
returns), `DeathEffectType` (`"dissolve" | "slice" | "sink" | "flash" | "burn" | "shatter" | "squash"`) and
`DeathEffectInput` (`{ type: DeathEffectType | "none", durationMs?, params? }`, what `setDeathEffect` takes). It also
gets the room graph types `RoomGraph` (`{ rooms: RoomGraphRoom[], startRoomId, endRoomId }`, what `getRoomGraph`
returns) and `RoomGraphRoom` (`{ id, kind: "room" | "corridor", name, rect: { x, z, w, h }, connections: number[] }`).
