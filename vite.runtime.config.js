import { defineConfig } from 'vite'
import path from 'node:path'

// Standalone game runtime (src/runtime/index.ts): a single <script>-loadable
// file exposing window.Roguelike, plus an ESM build. three and atomic-core
// are bundled in; library mode inlines assets, so the tile atlas is too.
export default defineConfig({
  publicDir: false,
  resolve: {
    alias: {
      // Same as vite.config.js: use atomic-core's ESM build, not its IIFE.
      'atomic-core': path.resolve(
        __dirname,
        'node_modules/atomic-core/dist/atomic-core.js',
      ),
    },
  },
  build: {
    outDir: 'dist-runtime',
    emptyOutDir: true,
    sourcemap: true,
    // The default minifier's name mangling breaks rendering (no walls or
    // ceiling, the floor stretching to the horizon): something in
    // three/atomic-core depends on function/class names. Minify, but keep names.
    minify: false,
    rolldownOptions: {
      output: { minify: { compress: true, mangle: { keepNames: true } } },
    },
    lib: {
      entry: path.resolve(__dirname, 'src/runtime/index.ts'),
      name: 'Roguelike',
      formats: ['iife', 'es'],
      fileName: (format) => `Roguelike-runtime.${format === 'es' ? 'js' : `${format}.js`}`,
    },
  },
})
