[Documentation index](../../DOCUMENTATION.md)

## 3c Objects, effect stacks, dialogue and links

```ts
interface PlacedObject {
  id: string;
  kind: "playerStart" | "stairs" | "decoration" | "monster" | "npc" | "loot" | "trap" | "item";
  x: number; z: number;
  facing?: Facing;        // the way the object faces; a wall-mounted object sits on the OPPOSITE wall (project version 6; see the `wall` footprint in the trap registry section)
  offsetX?: number; offsetZ?: number; yaw?: number; scale?: number; // ObjectPlacement conventions
  trapType?: string;      // registry id when kind === "trap"
  area?: CellRef[];       // extra cells for "area" footprints
  to?: CellRef;           // far cell for "edge" footprints (tripwire)
  props: Record<string, unknown>; // values keyed by the type's parameter schema, plus optional `name`, `effects`, `tint` / `tintStrength` and (monsters, the player start, destructible billboard furniture) `deathEffect` (below)
}

// props.tint (`#rrggbb`, unset or "" = none) and props.tintStrength (0..1, default 1): optional, on
// every object that can be drawn as a billboard and on the player start (the party sprite).
// White, strength 0 and a malformed colour all mean untinted (section 5, "Tint").
// props.effects (optional, any object that can be drawn as a billboard, and the player start for
// the party sprite): an ordered sprite effect stack, at most 8 entries (section 5, "Sprite effects").
interface SpriteEffect {
  id: string;             // stable entry id, "fx1", "fx2"... (the lowest unused number)
  type: "outline" | "flicker" | "wobble" | "glow" | "dissolve";
  enabled: boolean;
  params: Record<string, number | string | boolean>; // the type's settings; colours are lowercase "#rrggbb"
}

// props.deathEffect (optional, monsters, the player start and destructible furniture drawn as a billboard):
// the animation its sprite plays when it is slain (a monster), when the party is down (the player start's
// party sprite) or when it is destroyed (furniture; section 5, "Death effects"). Absent = none: a monster
// is removed at once, the party sprite just stays on its dead look, furniture turns to debris (or goes) at once.
interface DeathEffect {
  type: "dissolve" | "slice" | "sink" | "flash" | "burn" | "shatter" | "squash";
  durationMs: number;     // whole ms, 100..5000 (default 800)
  params: Record<string, number | string | boolean>; // the type's settings; colours are lowercase "#rrggbb"
}

// props.sounds (optional): the object's own sounds, an ObjectSounds: an SfxDef per event id, and `ambient`
// (section 11.10). Cleaned on load.

// props.dialogue (NPCs only; section 5, "NPCs"): the whole conversation, as the flow chart editor draws it.
interface DialogueFlow {
  lines: DialogueLine[];  // every line, at most 64; the `opening` ones, in this order, are Start's pins: the first of those whose condition holds plays
  nodes: DialogueConditionNode[]; // the NPC's one set of condition nodes, shared by its lines and gates; at most 64
  branches?: DialogueBranch[]; // comparisons between lines, at most 64; absent = none
  startBranch?: string;   // the branch wired to Start: asked before the opening lines, which play when it leads to no line; absent = none
  start: { x: number; y: number }; // flow chart positions (whole numbers) of the Start node
  end: { x: number; y: number };   // kept for older editors, not drawn
}
interface DialogueBranch {
  id: string;             // unique among the NPC's branches and lines ("b1", "b2"...): goto, next, yes and no name either
  value: string;          // the text to check, at most 400 chars, with {tokens}; "" = not filled in yet: goes by No
  op: DialogueCompareOp;
  compare: string;        // what to compare it with, written the same way; always "" for set / unset
  yes: string | null;     // the line or branch to go on to when the comparison holds; null = end the talk
  no: string | null;      // and when it doesn't
  x: number; y: number;   // flow chart position (whole numbers)
}
interface DialogueLine {
  id: string;             // stable, unique within the NPC ("l1", "l2"... the lowest unused number); choices jump by it
  when: string | null;    // the id of the condition node wired into the line's condition ("if") pin; null = always
  pages: string;          // the text; blank lines split it into pages (at most 4000 chars); may hold {tokens}
  voice?: string;         // the line's recording: a name in Project.sounds (trimmed, 1..400 chars); missing = none
  voiceFor?: string;      // the screen text's bare words when it was recorded, where the recording says something else on purpose; editor only
  once: boolean;          // skipped by line picking once it has played
  choices: DialogueChoice[]; // at most 4
  next?: string;          // the line (or branch) that follows, with no choice to make; absent = the talk ends. Never beside choices
  x: number; y: number;   // flow chart position (whole numbers)
  opening: boolean;       // on Start: a talk can open with this line; false = a line or choice leads to it. Missing in saved data = true
  choicesAt: { x: number; y: number } | null; // where its choices block sits (whole numbers); null = not placed yet, no choices, or choicesOf is set
  choicesOf?: string;     // this line shares the choices block of the line with this id; `choices` is then a copy of that line's, so a player of the dialogue can ignore it
}
type DialogueConditionNode = DialogueCompareNode | DialogueGateNode;
type DialogueCompareOp = "eq" | "ne" | "lt" | "le" | "gt" | "ge" | "set" | "unset"; // = ≠ < ≤ > ≥ "is set" "is not set"
interface DialogueCompareNode {
  id: string;             // unique within the NPC ("n1", "n2"... the lowest unused number)
  kind: "compare";
  key: string;            // a quest token key ("" = not filled in yet: never holds)
  op: DialogueCompareOp;
  value: string | number | boolean | null; // always null for set / unset; null for another op = never holds
  x: number; y: number;
}
interface DialogueGateNode {
  id: string;
  kind: "and" | "or" | "not";
  inputs: string[];       // condition node ids, no duplicates, not itself, at most 16
  x: number; y: number;
}
interface DialogueChoice {
  label: string;          // trimmed, 1..400 chars as written; may hold {tokens}
  token: { key: string; op: "set" | "clear" | "increment" | "decrement"; value: string | number | boolean | null } | null; // applied when chosen
  goto: string | null;    // the id of a line to jump to, or of a branch to go through (kept even if nothing has it), or null = end the talk
  action?: string;        // for the game: "buy", "sell" or any other name (trimmed, 1..40 chars), sent as the `talkaction` event; missing = none
}

interface Link {
  id: string;
  from: string;           // PlacedObject id (source)
  to: string;             // PlacedObject id (target)
  action: "activate" | "toggle" | "enable" | "disable" | "open" | "close" | "lock" | "unlock";
  event?: LinkEvent;      // "any" | "enter" | "leave" | "interact" | "tamper" | "on" | "off": which of the source's events fires it (section 6.5). The editor always writes it; absent only in saves from before per-link events, which the load migration fills in
}
```
