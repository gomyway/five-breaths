// Bundles main, preload and renderer with esbuild.
import { build } from 'esbuild';

const common = { bundle: true, sourcemap: false, logLevel: 'warning', target: 'es2022' };
await Promise.all([
  // The SDK stays external in main: it loads its native runtime from node_modules.
  build({ ...common, entryPoints: ['src/main.ts'], outfile: 'dist/main.js', platform: 'node', format: 'cjs', external: ['electron', '@smartspectra/node-sdk', '@smartspectra/node-sdk/*'] }),
  build({ ...common, entryPoints: ['src/preload.ts'], outfile: 'dist/preload.js', platform: 'node', format: 'cjs', external: ['electron'] }),
  build({ ...common, entryPoints: ['src/renderer/app.ts'], outfile: 'dist/renderer.js', platform: 'browser', format: 'iife' }),
]);
