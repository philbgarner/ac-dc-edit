[Documentation index](../../DOCUMENTATION.md)

## 5b NPCs

An NPC (`kind: "npc"`, the palette's ☺ NPC entry, the **NPCs** filter chip) is a friendly character: it ambles about,
blocks its cell and talks when the party talks to it. It is drawn as a billboard (placeholder `SB_NPC`, a green "N")
with idle sway on by default, and takes Scale, tint and sprite effects like other billboards. Its name (`props.name`,
blank = "NPC") is shown in the log, the talk and the hover tooltip.

**Movement.** Each NPC may take a step every **Moves every** (`speed`) turns, after the monsters move (never in combat
sub-steps). It picks among its free orthogonal neighbours (in N, E, S, W order) and "stay put" with one roll on the
simulator's rng, so it often just stands. `movement` decides where it may step:
- `stay`: never moves (and rolls nothing).
- `tether`: within **Leash** cells (Chebyshev distance) of the cell it was placed on; a leash of 0 never moves.
- `room`: only onto cells of the chosen **Room** (a picker of this level's rooms; a room that no longer exists is listed
  as "(missing room N)"). When that room has no open cells (deleted or painted out) or Room is unset, it uses its tether
  instead. An NPC placed outside its room never moves (it only steps onto allowed cells); the Inspector warns "This NPC
  is outside its room: it won't move until it's placed inside."

A free cell is open floor (walkable, not sealed), not the party's cell, and not held by a monster or another NPC.
Missing props read with the defaults (movement `tether`, leash 3, room 0, speed 2, dialogue none).

**Nothing can hurt it, and it fires nothing.** Traps, thrown potions, click damage, smashing and combat never touch it;
monsters never target or follow it and path around it. Its steps set off no plates, stairs or teleporters. It is never a
link source or target (section 6.5). A falling block that seals its cell shoves it aside like a monster (section 7.5).

**Dialogue** (`dialogue`, single selection only). The Inspector shows a **Dialogue** row with "\<n> lines, \<m>
conditions", "⚠ \<k>" when the dialogue has problems, and an **Edit dialogue…** button (disabled while the preview
runs). The button opens a large modal, "Dialogue: \<name>", with a flow chart of the whole conversation on the left and
a side panel on the right. Talking to the NPC plays the **first line, in Start order, whose condition holds**. The chart
has:
- **Start**: one numbered row per line, in priority order, each wired to its line. These wires can't be rewired or
  deleted; ▲ / ▼ (on the Start node, or in the side panel for a line or for Start) reorder the priority. Ids stay, so
  jumps and played lines keep working.
- **Lines**: a header with the priority number and id, a **Once** badge when set, and the first page as a title (40
  characters, or "(no text)"). On the left an **if** pin (the condition) and an enter pin (where choices and Start
  arrive); on the right one pin per choice, labelled with the choice.
- **End talk**: a choice wired here ends the talk. A choice is always wired somewhere: an unwired choice is drawn into
  End talk, because it ends the talk. A choice whose target line is missing is drawn into End talk as an orange dashed
  wire.
- **Comparators** test one quest token, read "gold ≥ 10" or "met is set", and have one output pin. **AND / OR / NOT
  gates** take any number of inputs (up to 16) and have one output pin.

Drag from a choice pin to a line's enter pin (or to End talk) to point the choice there; dragging again re-points it.
Drag from a comparator or gate output to a line's **if** pin (replacing any earlier condition) or to a gate's input. One
condition node can feed several lines and gates. A line with nothing in its **if** pin always matches. Wires that can't
connect (a choice into an **if** pin, a condition into an enter pin, a gate into itself or into a loop, a duplicate
input, a full gate) are refused while dragging. Select a node or wire and press Delete or Backspace to remove it: a
deleted choice wire snaps back to End talk; a deleted condition wire leaves the line always matching; a deleted line
turns choices that jumped to it into End talk; a deleted condition node leaves every gate and line it fed (those lines
then always match). Start and End talk can't be deleted. The toolbar has **Add line** (up to 32), **Add
comparator**, **AND**, **OR**, **NOT** (up to 64 condition nodes; the buttons are disabled at the caps; new nodes appear
in the middle of the view) and **Fit view**. Dragging nodes moves them (saved with the project); the view fits the chart
each time the modal opens.

Clicking a node edits it in the side panel:
- **Line**: **Text** (blank lines split it into pages, which the host pages through), **Once** ("Only once (skipped
  after it has played)"; the NPC remembers the lines it has played, saved in checkpoints), and the **Choices** (up to
  4): a **Label**, an optional **Token** change (None, set, increment, decrement, clear, with a key and, except for
  clear, a value; a blank value means `true` for set and 1 for increment/decrement) and ✕ to remove it. Then **Add
  choice**, **Delete line** and ▲ / ▼. A jump plays its target whatever its condition or Once (and marks it played).
- **Comparator**: **Key** (suggesting the project's token keys), **Operator** and **Value** (hidden for is set / is not
  set; typed like a token value: `true` / `false` are booleans, plain decimals numbers, anything else trimmed text;
  blank = none). The rules: `=` holds when the token equals the value exactly (so `10` matches the number 10, not the
  text "10"), `≠` when it doesn't (an unset token counts as not equal); `<`, `≤`, `>`, `≥` hold only when both the token
  and the value are numbers; **is set** holds when the token exists and is not `false`, `0` or empty text, **is not
  set** otherwise. A comparator with no key, or with no value for an operator that needs one, never holds.
- **Gate**: **Kind** (AND / OR / NOT) and Delete. Gates work like the map's logic gates: AND holds when every input
  holds, OR when any does, NOT when none does (NOT with several inputs is NOR). A gate with no inputs never holds, and a
  gate in a loop never holds.
- With nothing selected the panel explains the wiring. Conditions are data, never evaluated as code.

Each edit is one undo step (dragging commits when dropped, text when the field loses focus); Ctrl+Z, Ctrl+Shift+Z and
Ctrl+Y work inside the modal, but the map's other shortcuts (Delete, copy, paste, tools) are off while it is open. Esc
or ✕ closes it; it also closes when the preview starts or the NPC goes (deleted, or undone past its placement).

Under the side panel the editor lists the problems, and nodes with a problem get an orange dashed outline: a line with
no text; a choice that jumps to a missing line; a comparator with no token key, with no value, or with a number operator
and a value that isn't a number; a gate with no inputs or in a loop (it never holds); and a condition node not connected
to any line. Talking to an NPC with no line whose condition holds logs "\<name> has nothing to say." (no talk opens, no
turn passes).

**Talking.** In play the party talks by clicking the NPC (adjacent, or within the click range and in view), by
interacting while facing it, or by walking into it. None of these takes a turn, and no talk can open during a fight
("Not now: you're in a fight"; walking into it then logs "\<name> is in the way"). While a talk is open the game holds:
no turn passes, the idle clock stops (even mid-rest), and actions are refused until the host closes it (section 11.5,
`answerTalk` / `endTalk`). Talking to an NPC gets the party up from a rest (section 7, "Rest points"). Since walking
into an NPC talks rather than swapping places, keep NPCs out of one-wide chokepoints, or give them Stay or a small leash
away from them: an NPC in a one-wide corridor holds the party up until it ambles on.
