[Documentation index](../../DOCUMENTATION.md)

## 4.8 Dungeon window

**Dungeon…** beside the level tabs opens a window with a diagram of the project's levels and a list of what is wrong
with how they fit together, and counts each level's loot. Only the loot tools change the project.

**Diagram.** Each level is a box with its plan: grey is open floor, yellow stairs, teleporters and slides, blue
checkpoints, and green the player start. ★ marks the level the game starts on. The rows go by how many levels away from
the start a level is; what nothing connects to the start stands below them, under "Not connected to the start". A line
says what connects two levels (stairs, teleporters, slides, pits), and its arrows which ways it leads. Click a level to
open it.

**Loot.** Each box shows what its level's loot is worth, and the Loot section lists it for the level chosen there (the
open one at first): coins, gems and items, by container type, floor item and what monsters and breakables drop. Under
each kind stands where its worth comes from, such as the items inside, which count at their catalogue value. The
numbers are averages of what the game rolls, at the level's depth. Click a line to use the tools on that kind only, and
again for all of it. Each tool is one undo step, and **Undo** in the section takes back the last.
- **Halve coins**, **Double coins** and **Set**, which changes the coins until everything chosen is worth about that
  much. Piles keep their proportions, and dice stay dice (3d6 halved is 1d6+2). Gems and items aren't changed, so the
  worth can't go below theirs. With no coins anywhere, the containers share the new amount evenly.
- **Empty** takes the coins and gems out of containers picked at random until that share of them is empty.
- **Remove** takes that share of the containers and floor loot off the level, picked at random.

The **Items** list below them has every item in what is chosen, also those deleted from the catalogue. **−1** takes out
the last one placed and says where it was, **All** takes out every one; what held them stays. These do take keys.

Empty and Remove leave alone containers that hold items, and Remove also leaves keys and anything with a link. To add
loot, use **Decorate…** (4.6c). The numbers and tools are in `src/model/levelLoot.ts`.

**Music overlaps.** The places on the level chosen there where the party hears several layers at once: in two or more
music areas (section 4.9), or in one where a fight adds its music. It counts only cells the party can get to. Point at
one to see its cells in pink on the level's plan, and click it to go there. **Listen** plays the piece as it sounds
there, and **Battle** adds the fight. The section is there only when something overlaps.

A **⚠** beside one is a hint; hover over it to read it. Nothing has to be done about it, and it changes nothing. The
sounds are compared for:
- **Too loud:** together they go over full volume by 1 dB or more, for 2% of the time or longer, so they distort.
- **Two basses:** two layers are both strong below 150 Hz for at least half of the time.
- **Doesn't fit:** a stem is over 0.1 s longer or shorter than whole bars, so it is cut off or leaves a gap.

Whether the notes go together is for the ear. The overlaps are in `src/model/musicOverlaps.ts`, and the hints in
`src/audio/mixHints.ts`.

**Problems.** Red ones can't work; orange ones may be meant that way. Click one to go to the object: its level opens,
the object is selected and the map centres on it. The check finds:
- no player start, or a second one, which the game doesn't use;
- no checkpoint in the project, or, once one level has one, a level without;
- stairs, teleporters and slides with no destination, or one that is on a deleted level, outside its level or in solid
  rock, and pits with only solid rock below them;
- stairs to a level that nothing leads back from;
- levels that nothing leads to, or whose way in the party can't get to;
- locked doors that nothing opens, or whose keys, quest tokens and links the party can't get to. When no level has the
  key or the token, it is only a warning, as the game itself can give it (`giveItem`, `setToken`);
- monsters whose Casts item has no spell they can use (only Damage and Heal work), or isn't in the catalogue;
- endings that can't go off: the party can't stand on it, or, once something is linked to it (which stops it going off
  by foot), can't get to anything that activates it. It is only a warning while another ending can be reached. A project
  without an Ending is fine;
- sounds (a voice, a sound of the Audio tab or an object, a Broadcast's Sound that isn't a path or URL) that aren't in
  the project, or that a piece of music lacks. Only a warning, as the game can have the file;
- levels whose music was deleted, and rooms and Area triggers with a music area that the level's piece doesn't have.

**Where the party can get to.** The check starts at the player start and takes every key, token and lever it can reach,
on any level, until no more doors open. It is generous, so that what it reports is worth a look: furniture and monsters
never bar the way, hidden walls are found, a token that is set always meets the door's requirement, and timers,
receivers, quest token triggers and NOT gates always go off. Only rock, locked doors and illusory walls that are never
revealed (and have no link) are in the way. So it doesn't notice a key that is out of reach for another reason, such as
a chest that stays locked.

The rules are in `src/model/projectCheck.ts`, and the levels' connections in `src/model/dungeonLinks.ts`.
