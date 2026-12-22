import { build, type BuildOptions } from 'esbuild';
import fs from 'node:fs';

fs.rmSync('dist', { recursive: true, force: true });
const common: BuildOptions = { bundle: true, sourcemap: true, external: ['electron'] };
await Promise.all([
  build({
    ...common,
    entryPoints: ['src/main.ts', 'src/make-icons.ts'],
    outdir: 'dist',
    platform: 'node',
    format: 'esm',
    target: 'node24',
  }),
  build({
    ...common,
    entryPoints: ['src/preload.ts'],
    outfile: 'dist/preload.cjs',
    platform: 'node',
    format: 'cjs',
  }),
  build({
    ...common,
    entryPoints: ['src/renderer.ts', 'src/widget.ts'],
    outdir: 'dist',
    format: 'iife',
  }),
]);
fs.cpSync('static', 'dist', { recursive: true });
