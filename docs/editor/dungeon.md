[Documentation index](../../DOCUMENTATION.md)

## 4.8 Dungeon window

**Dungeon…** beside the level tabs opens a window with a diagram of the project's levels and a list of what is wrong
with how they fit together. It only reads the project.

**Diagram.** Each level is a box with its plan: grey is open floor, yellow stairs, teleporters and slides, blue
checkpoints, and green the player start. ★ marks the level the game starts on. The rows go by how many levels away from
the start a level is; what nothing connects to the start stands below them, under "Not connected to the start". A line
says what connects two levels (stairs, teleporters, slides, pits), and its arrows which ways it leads. Click a level to
open it.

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
  without an Ending is fine.

**Where the party can get to.** The check starts at the player start and takes every key, token and lever it can reach,
on any level, until no more doors open. It is generous, so that what it reports is worth a look: furniture and monsters
never bar the way, hidden walls are found, a token that is set always meets the door's requirement, and timers,
receivers, quest token triggers and NOT gates always go off. Only rock, locked doors and illusory walls that are never
revealed (and have no link) are in the way. So it doesn't notice a key that is out of reach for another reason, such as
a chest that stays locked.

The rules are in `src/model/projectCheck.ts`, and the levels' connections in `src/model/dungeonLinks.ts`.
