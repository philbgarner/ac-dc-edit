[Documentation index](../../DOCUMENTATION.md)

## 4.9 Audio

The **Audio** tab says what the game sounds like. What is heard in play, and when, is in section 11.10.

**Sound effects.** Every event that can make a sound, in groups. Pick one of the project's sounds, or **Choose file…**
to add one, and **Play** to hear it. A new version of a file takes the old one's place when nothing else uses that; else
it gets a number. **Only assigned** hides the events without a sound. **Settings** opens:
- **Volume**, 0 to 200%.
- **Pitch**, in semitones. It works like tape speed: higher is also shorter.
- **Vary**: each time it plays it is up to this many semitones higher or lower, so that steps don't all sound alike.
- **Low-pass** and **High-pass**: the first muffles (cuts what is above), the second thins (cuts what is below).
- **Fades out at**: how many cells away it is silent, 8 at first. The party's own sounds don't have it.
- **Loop**, on Resting and Underwater, which last until something ends them.
- **Play / Stop** plays it with these settings; a change is heard at once. **Reset** puts them all back.

The settings belong to the event, not to the file. Assigning sounds isn't part of undo.

**Sounds on one object.** The Inspector's **Sounds** group lists the events of the selected object: a door's opening, a
monster's steps. "Project's sound" is what the Audio tab says, and "Silent" plays nothing. **Ambient** loops while the
party is near, such as a torch crackling, and stops while a light is out. **Sounds to all others of its type** copies
the whole group to every object of that type on the level. These are part of undo.

**Music.** Pieces that change on the beat with where the party is and whether it fights. They are made in undersong's
studio (https://philbgarner.github.io/undersong/).
- **Import…** takes the studio's file: `.undersong.zip`, with its audio, or `.undersong.json`, which uses the project's
  sounds of the same names. **Add files…** then adds the missing ones. Nothing is imported when a file in it can't be
  used, and the status line says why: the studio takes `.aac` and long WAVs, a project doesn't. A project holds at most
  64 pieces.
- **Default music** is what a level plays that chooses nothing else. The first piece imported becomes it. A level picks
  its own piece, or Silence, in the Level tab (section 4.6d).
- **Areas.** The studio's areas, as many as the piece has, are the music areas you can give to rooms (section 4.6a) and
  Area triggers (section 6.3). Where they overlap, their layers add up. Whole loops can't: the one entered last plays.
  The Dungeon window (section 4.8) lists the overlaps on the map.
- **Areas that are on by themselves.** Under **Battle music** each area can also be on **at low HP** (at or below
  a percentage of the party's max HP, until it is healed or dies) or **by quest token** (as on doors: `name`,
  `name=value` or `name>=n`, any one of several). It then adds its layer wherever the party is, on every level that
  plays the piece, next to the rooms and triggers that are the area. A tide's token starts as `tide=high`, and the music
  follows that tide on the other levels too. The Dungeon window's overlaps leave these conditions out.
- **Battle music** is the state a fight switches the piece to, on the next bar. It uses up one of its areas. "(no
  change)" leaves the fight to the piece's own battle rule, if it has one. It is added to the areas' layers, unless
  **Battle replaces area layers** is ticked.
- **Play** lets you hear a piece as in the game: a button for each area, and **Battle**. Switch several on to hear
  them together.
- **Credits** go into the game export's `credits`.
- **Replace…** imports a new version. The levels, rooms and triggers keep their choices, and so does the battle music
  if the state is still there. Audio files that only this piece uses are overwritten; others get a number.
- **Delete** also deletes the sound files that nothing else uses. Levels that chose the piece play the default.

**Arrangements.** The studio can put stems together into an arrangement, which plays them bar by bar. It is played live,
so a stem of a music area is heard in it only while the party is there. A level can play only some of a piece's
arrangements and stems (section 4.6d).

Pieces and the default aren't part of undo. What a level, room or trigger chose is.

**Sound files.** The files in the project, with their size and how many places use them (events, objects, spoken lines,
music and Broadcast traps). **Add files…** takes several at once. A project holds at most 512 files of 4 MB each, in
`ogg`, `oga`, `opus`, `mp3`, `wav`, `m4a`, `webm` or `flac`. `ogg` and `wav` loop without a gap; `mp3` usually has a
short silence at its ends. **Export for game** puts only the files that are used in the zip. A project's file holds
them all, and a level's file those that its objects play (section 10.3). The Dungeon window (section 4.8) warns about
missing ones.
