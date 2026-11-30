// Copies the in-browser voice detector's runtime files into static/vad/, so
// they're served from our own domain rather than a third-party CDN (which
// would see every voice tester's IP). Runs before `dev` and `build`; the
// output is gitignored because it's regenerated from node_modules.
//
// Must match what @ricky0123/vad-web loads at runtime: its audio worklet,
// the Silero v5 model, and the onnxruntime-web WASM build it imports
// ("onnxruntime-web/wasm" -> ort-wasm-simd-threaded.{mjs,wasm}).
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const vadDist = dirname(require.resolve('@ricky0123/vad-web'));
const ortDist = dirname(require.resolve('onnxruntime-web/wasm'));
const out = join(dirname(new URL(import.meta.url).pathname), '..', 'static', 'vad');

const files = [
	[vadDist, 'vad.worklet.bundle.min.js'],
	[vadDist, 'silero_vad_v5.onnx'],
	[ortDist, 'ort-wasm-simd-threaded.mjs'],
	[ortDist, 'ort-wasm-simd-threaded.wasm']
];

mkdirSync(out, { recursive: true });
for (const [dir, name] of files) copyFileSync(join(dir, name), join(out, name));
console.log(`copied ${files.length} voice detector assets to static/vad/`);
