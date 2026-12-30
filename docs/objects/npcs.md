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
a side panel on the right. Talking to the NPC plays the **first line on Start whose condition holds**; the other lines
(replies) play only when another line or a choice leads to them. The chart reads as a tree:
- **Start** ("Start: talks open with"): one numbered row per opening line, in priority order, each wired to its line.
  Reorder the priority with ▲ / ▼ here, or in the side panel for an opening or for Start. Ids stay, so jumps and played
  lines keep working. The last row, **+ new opening**, has a pin to drag from.
- **Dialogue blocks** (lines): a header with the id, after the priority number for an opening, a **Once** badge when
  set, and the first page as a title (40 characters, or "(no text)"). On the left an **if** pin (the condition; a reply
  shows it only when a condition is already wired) and an enter pin (where lines, choices and Start arrive); on the
  right one output, to a choices block or straight to the line that follows.
- **Choices blocks**: one input pin, which several lines can share, and one output pin per choice. A choice that ends
  the talk shows "ends talk" and has no wire; one whose target line is gone shows "missing line" in orange. An action
  shows as "[buy]".
- **Branches** split the talk by quest tokens on the way from one block to the next: one input pin, which any number of
  lines, choices and branches (and Start) can lead to, the comparison ("{gold} ≥ 10"), and a **Yes** and a **No**
  output. The player sees nothing of a branch. A side without a wire shows "ends talk".
- **Comparators** test one quest token for an **if** pin, read "gold ≥ 10" or "met is set", and have one output pin.
  **AND / OR / NOT gates** take any number of inputs (up to 16) and have one output pin.

Wires are drawn as square routes with corners and an arrowhead at the entry pin, going around the blocks where
there is a way; they are worked out from where the blocks are and are not saved.

Dragging a wire builds the conversation:
- **A dialogue block's output** to empty space creates its choices block, with one choice. Dropped anywhere on another
  dialogue block it leads **straight to that block**: the player goes on to it after the last page, with no choice to
  make. Dropped on another line's **choices block** it shares that block: after either line the player gets the same
  choices, and an edit to the block changes it for both. Any number of lines can share one. A line has a choices block
  or one such wire, not both: giving a wired line choices puts the wire on the first choice. Without either, the talk
  ends after the line.
- **A choice** to empty space creates the next dialogue block there, connected and not on Start; dropped anywhere on a
  dialogue block (its own included) it connects to that block. Dragging a wired choice re-points it; the old target
  stays.
- **A branch's Yes or No** connects like a choice: to a dialogue block, to another branch, or to empty space for a new
  dialogue block. A line's output, a choice and **+ new opening** can each be dropped anywhere on a branch. A branch
  wired to Start is asked before the opening lines: the talk opens with the line it leads to (that line's condition and
  Once are ignored), and with the opening lines only when it leads to none.
- **+ new opening** to empty space creates an opening line; dropped on a reply it puts that line on Start.
- **A comparator or gate** connects by pin only: to an opening's **if** pin (replacing any earlier condition) or to a
  gate's input. One condition node can feed several lines and gates. An opening with nothing in its **if** pin always
  matches.

Wires that can't connect (a condition into an enter pin, a gate into itself or into a loop, a duplicate input, a full
gate) are refused while dragging. A refused drop says why in the toolbar: a dialogue block's output on Start, a
condition node, the output of a block that has a choices block to itself, a choice on Start, a condition node or another
choices block, a condition on a reply, or a new line past the cap. A drop within 24 pixels of its pin creates nothing.

Select a block or wire and press Delete or Backspace to remove it. A choice, or a line, without its wire ends the talk.
A line without its wire from Start is off Start. A deleted condition wire leaves the line always matching. A deleted
dialogue block takes its choices block along (unless other lines share it), lines and choices that led to it end the
talk, and the lines after it stay. A deleted choices block takes all its choices; its only wire can't be deleted by
itself, but when several lines share it, deleting a wire takes just that line off. A deleted condition node leaves every
gate and line it fed (those lines then always match). Start can't be deleted.

The toolbar has **Add opening line** (up to 64 lines in a conversation), **Add branch** (up to 64), **Add comparator**,
**AND**, **OR**, **NOT** (up to 64 condition nodes; the buttons are disabled at the caps; new blocks appear in the
middle of the view), **Arrange** (lays the conversation out from left to right, as one undo step; it never runs by
itself) and **Fit view**. Dragging blocks moves them (saved with the project); the view fits the chart each time the
modal opens.

**Older conversations**, where every line sat on Start, are tidied on load without changing what plays: a line leaves
Start when an earlier line always plays before it (no condition, not Once) and a choice leads to it from a line that
stays. The rest stay, for you to **Take off Start**. Their choices blocks are placed beside their lines, and saved with
the first edit. The exact rule is in section 3, `props.dialogue`.

Clicking a block edits it in the side panel:
- **Start**: the opening lines, with ▲ / ▼ and ✕ (**Take off Start**).
- **Line**: **Text** (blank lines split it into pages, which the host pages through; quest tokens in braces are filled
  in, see below), **Voice** (a recording of the line, one for all its pages: **Choose file…** adds a sound file to the
  project, up to 4 MB, and the list picks one that is there; **Record voices…**, below, makes them. **Export for game**
  puts it in the zip. The preview plays it; in a game the runtime names it in `talk` and the page plays it) and **Once**
  ("Only once (skipped after it has played)"; the NPC remembers the lines it has played, saved in checkpoints; hidden
  for a reply unless it is set). Without choices, **Leads to** shows the line that follows, with **New line** when there
  is none and **End talk** to unwire it. Then **Add choices** when it has none, **Take off Start** or **Put on Start**
  (which makes it last in priority), **Delete line**, and ▲ / ▼ for an opening. A line taken off Start keeps its
  condition and Once, but a jump ignores both (and marks the line played).
- **Choices** (up to 4): for each a **Label**, an optional **Token** change (None, set, increment, decrement, clear,
  with a key and, except for clear, a value; a blank value means `true` for set and 1 for increment/decrement), an
  optional **Action** for the game (None, Buy, Sell, or Other with a name of your own; the runtime sends it as
  `talkaction`, so the game can open its shop, and the preview only names it in the log), ✕ to remove it, and **Leads
  to**: the target line, with **New line** when there is none (a way to add the next block without dragging) and **End
  talk** to unwire it. Then **Add choice** and **Delete choices**. The block goes with its last choice.
- **Branch**: **Value**, **Operator** and **Compare with** (hidden for is set / is not set), then where **Yes** and
  **No** lead, each with **New line** and **End talk**, and **Delete branch**. Both texts can hold quest tokens in
  braces, as in a line's text: `{gold}` against `10`, or `{gold}` against `{price}`. They are filled in as the talk gets
  there, after the token change of the choice that led to it, then read as a token value is typed: `true` / `false`, a
  number, else text. So, unlike in a comparator, a token that holds the text "10" equals `10`, and one that isn't set
  counts as empty text. `<`, `≤`, `>`, `≥` need a number on both sides; without them, or with a side left blank, the
  talk goes on by No.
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

**Record voices…** in the toolbar has barrow (`barrow serve`) speak the lines. Characters, with their voice, mood, mix
and number of takes, are made in barrow (F6, then F7). The window picks the one that already speaks this NPC's lines,
else the one called like it. Each line with something to say has a row:
- **What it needs**: new to barrow, not recorded yet, recorded in barrow and only to be added, up to date, its words
  have changed since, or it plays another sound. The first three and changed ones are ticked to begin with. Ticking one
  that is up to date asks for new takes.
- **What is said**, which can differ from the text on screen: tags such as `<chuckle>` are acted out. To begin with it
  is the text without its quest tokens (as if none were set), with a stage direction such as `*chuckles*` as a tag and
  others, such as `*sneering*`, left out. A line that says something else on purpose is remembered (`voiceFor`) until
  its text changes.
- **Mood**, and **Play** for the recording it has.

**Record** puts the lines in barrow's cast and records what is missing, which takes about twice a line's length for each
take. It goes on when the window or the dialogue is closed. At the end the files join the project's sounds, each named
after the line's id in barrow, and the lines play them, as one undo step (the files stay). **Export for game** puts them
in the zip. **Stop** uses what is finished. If the page is closed, barrow goes on: open the window again and add the
lines. A line marked "listen to it" was recorded, but barrow couldn't make out a word, often a made-up name. barrow
never replaces a line that was edited by hand in its final cut. The code is in `src/llm/voices.ts` and
`voiceSession.ts`.

**Quest tokens in the text.** A line's text and a choice's label can show the session's quest tokens, in braces:

| Written | Shown |
| --- | --- |
| `Hello {character-name}` | The token's value: "Hello Mira". Nothing when it isn't set. |
| `{met ? Hello again. : Who are you?}` | The first text when the token is set (not `false`, `0` or empty), else the second. |
| `{!met ? I don't know you.}` | The same for a token that is not set. Without `:` nothing shows otherwise. |
| `{gold >= 10 ? Rich! : Poor.}` | The first text when the comparison holds: `=` (or `==`), `!=`, `<`, `<=`, `>`, `>=`. |
| `{hero ? {hero} : {rank = captain ? Sir : stranger}}` | The texts can hold more braces. |

The comparisons follow the comparator's rules (above), and the value is typed the same way; in quotes it is always text
(`{code = "10" ? …}`). A test is one comparison: for "and", put a second one inside the first one's text. The spaces and
line breaks around the two texts are left out, and the first text ends at the first `:`; put a text in quotes to keep
its spaces or a `:` in it (`{met ? "Hours: 9 to 5" : Closed}`). `\{` and `\}` are plain braces.

The tokens are read when the line opens, after the token change of the choice that led to it, and the open line then
stays as it is. Pages are split afterwards: a line or page that shows nothing is left out, and a text can hold a blank
line. Braces inside a token's value are shown, not filled in. Braces that can't be read are shown as written, and listed
as a problem. The side panel also names the tokens that nothing in the project sets (the player start, a setter or a
choice): they are misspelt, or set by the game with `setToken`. Text in braces from before 1.5.0, such as `{sighs}`, now
counts as a token and shows nothing: write `\{sighs\}`. Older runtimes show all braces as written.

Each edit is one undo step (dragging commits when dropped, text when the field loses focus); Ctrl+Z, Ctrl+Shift+Z and
Ctrl+Y work inside the modal, but the map's other shortcuts (Delete, copy, paste, tools) are off while it is open. Esc
or ✕ closes it; it also closes when the preview starts or the NPC goes (deleted, or undone past its placement).

Under the side panel the editor lists the problems, and blocks with a problem get an orange dashed outline: a line with
no text; braces in a text or label that can't be read; a line, choice or branch that leads to a missing line; a branch
with a side left blank, no quest token in either, a number operator and a text that isn't a number, no wire out, or
nothing on Start leading to it, or that can lead back to itself with no line on the way (the talk would end there);
lines that lead round in a circle with no choice on the way (the talk never ends by itself); a line that never plays (it
isn't on Start and nothing on Start leads to it); no line on Start; a comparator with no token key, with no value, or
with a number operator and a value that isn't a number; a gate with no inputs or in a loop (it never holds); and a
condition node not connected to any line. Talking to an NPC with no line on Start whose condition holds logs "\<name>
has nothing to say." (no talk opens, no turn passes).

**Talking.** In play the party talks by clicking the NPC (adjacent, or within the click range and in view), by
interacting while facing it, or by walking into it. None of these takes a turn, and no talk can open during a fight
("Not now: you're in a fight"; walking into it then logs "\<name> is in the way"). While a talk is open the game holds:
no turn passes, the idle clock stops (even mid-rest), and actions are refused until the host closes it (section 11.5,
`answerTalk` / `continueTalk` / `endTalk`). Talking to an NPC gets the party up from a rest (section 7, "Rest points").
Since walking into an NPC talks rather than swapping places, keep NPCs out of one-wide chokepoints, or give them Stay or
a small leash away from them: an NPC in a one-wide corridor holds the party up until it ambles on. A game can take an
NPC away for good with `removeNpc(id)` (section 11.5a).
