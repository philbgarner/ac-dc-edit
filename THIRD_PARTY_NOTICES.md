# Third-party notices

The code of this project is under the MIT license ([LICENSE](LICENSE)). These parts are not:

## Fonts and glyphs: CC BY-SA 4.0

From the Ultimate Oldschool PC Font Pack by VileR, (c) 2016-2020, https://int10h.org/oldschool-pc-fonts/, under
[Creative Commons Attribution-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-sa/4.0/):

| Files | What | License text |
| --- | --- | --- |
| `src/assets/fonts/WebPlus_IBM_VGA_9x16.woff` | The editor's font | `src/assets/fonts/LICENSE-IBM-VGA.txt` |
| `src/assets/fonts/Bm437_IBM_BIOS.FON` | Source of the glyph sprites | `src/assets/LICENSE-ascii-atlas.txt` |
| `src/assets/asciiAtlas.png`, `asciiAtlas.json` | Glyph sprites baked from that font (an adaptation) | `src/assets/LICENSE-ascii-atlas.txt` |

The built runtime contains the glyph sprites, so **a game that ships the runtime must give this credit too**. The game
export's `credits` field has the line to show.

## Sounds

`public/sfx/alarm.wav` is not third-party: Phil Garner made it, and it is under this project's MIT license.

## Libraries in the built runtime

`npm run build:runtime` bundles these into `Roguelike-runtime.js` and `Roguelike-runtime.iife.js` (a copy is in
`examples/`).

- **atomic-core** (https://github.com/philbgarner/atomic-core): code in the public domain (Unlicense).
- **three.js** (https://threejs.org):

```text
The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

- **undersong** (https://github.com/philbgarner/undersong):

```text
MIT License

Copyright (c) 2026 Phil Garner and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

- **fflate** (https://github.com/101arrowz/fflate):

```text
MIT License

Copyright (c) 2026 Arjun Barrett

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

The editor also uses the packages listed in `package.json`, each under its own license; they are installed by npm and
not included here.
