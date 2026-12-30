[Documentation index](../../DOCUMENTATION.md)

## 10.3 Project and level zips (`*.Roguelike.zip`, `*.Roguelike-level.zip`)

What **File ▾ > Save** and the Level tab's **Export level** download (`src/export/projectZip.ts`). **Open…** and
**Import level** take these and the plain JSON of older versions (section 10.1), whatever the file is called.

| File in the zip | What it is |
| --- | --- |
| `<title>.Roguelike.json` or `<level>.Roguelike-level.json` | The project or level of section 10.1, but for its sounds and skies |
| `sounds/<name>` | The sounds: all of a project's, or those that the level's objects play |
| `skies/sky1_east.png`… | The sky images: all of a project's, or those of the level's sky |
| `<pack>.png`, `<pack>.json`, `<pack>.height.png` | Projects only: the texture pack, as **Export pack** writes it (section 9.4) |

In this JSON `sounds` is `{ name }[]`, and each sky face is a file name. Its `format` is `"Roguelike-project-zip"` or
`"Roguelike-level-zip"`: the JSON on its own is refused, as it would open without its sounds and skies and lose them at
the next save. Files are found by what they hold, so a zip that was unpacked and zipped again (also inside a folder)
still opens. A sound or image that is gone from the zip is named in the status line, and the rest opens. A zip that
holds something else (a game, a texture pack) is refused with a message that says what it is.

**The project's texture pack** goes in the zip when it is saved in this browser and has tiles; the status line says when
it couldn't. So sharing a project shares its art. Opening the zip opens the pack too, without asking:

- A saved pack with the same tiles and roles is used as it is (looked for by the project's pack id, then by its name).
- Else the pack is added. When a saved pack has its id or name but was changed since, that one stays, and the one from
  the zip gets a number (`bricks-2`).

**A level's sounds** are added to the project it is imported in. The same file isn't stored twice. When the project has
another sound of that name, the level's gets a number, and its objects play that one. A project holds at most 512
sounds: the status line says how many were left out. Pieces of music and texture packs aren't in a level's zip.
