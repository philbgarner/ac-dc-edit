# Atomic Core Editor (`ac-dc-edit`)

A React + TypeScript + Vite level editor for grid dungeon crawlers, built on atomic-core, with a framework-free runtime
(`src/runtime`) that games load to play the exported levels.

- `src/model`: the document (types, operations, store, save format). `src/traps`: trap registry and simulator.
  `src/runtime`: the game session. `src/engine`: atomic-core rendering. `src/components`: the editor UI.
- Logic stays in pure modules with vitest tests beside them (`*.test.ts`).
- Saved projects must still load: new fields are optional, and migrations go in `deserializeProject`
  (`src/model/serialize.ts`).
- Any runtime API change (methods, events, exported types) is documented in `docs/`.
- Checks: `npm run build`, `npm test`, `npm run lint` (0 errors).
- Art that isn't ours never goes in the repository, nor does a runtime built with it: `npm run build` puts a local
  `src/assets/tileAtlas.png` inside `examples/Roguelike-runtime.iife.js`.

## Reading the docs

`DOCUMENTATION.md` is a short index; the text is in `docs/` (~125k tokens, so never read it all). Look things up by name:

```bash
scripts/doc-find.sh skillcheck                # the entry for an event, method, option, trap or panel (~300 tokens)
scripts/doc-find.sh --section 11.6b           # one section; 11.6 lists its parts
scripts/doc-find.sh --toc 11                  # sections under a number, with their cost
```

**Use it every time you look in `docs/`; never `grep`, `sed`, `cat`, `head` or `tail` a file there.** It prints the
whole entry word for word, so you can edit from its output, then one line for each other section that mentions the name.
Phrases work too, even where the text is folded over two lines (`grep` misses those). One name or phrase per call. The
only exception: the Read tool on the lines it gave, when Edit needs a Read first. Check your edits with `git diff`. The
end of `DOCUMENTATION.md` says how to add an entry or section; `npx vitest run src/docs.test.ts` checks it.
