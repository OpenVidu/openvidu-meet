// Vendors the runtime assets LiveKit needs into src/assets, so the Angular
// application builder (which only accepts asset inputs inside the project root)
// serves them and the app loads them from the Meet server instead of a CDN:
//   1) livekit-client's E2EE Web Worker                      -> src/assets/livekit/
//   2) @mediapipe/tasks-vision WASM (used by                 -> src/assets/mediapipe/wasm/
//      @livekit/track-processors for the virtual background)
//   3) emoji-picker-element-data, the CLDR emoji of each     -> src/assets/emoji/
//      Meet language, for the chat's emoji picker
//   4) pdfjs-dist's worker, which draws the PDFs of the chat -> src/assets/pdfjs/
// They are version-coupled to their packages, so they are copied from node_modules
// on every build/serve/install (gitignored) instead of being committed. Resolving
// via require.resolve keeps it robust to pnpm hoisting and the track-processors
// fork (link: override). The selfie-segmenter .tflite model is NOT here: it ships
// with no npm package, so it stays committed under src/assets/mediapipe/.
import { createRequire } from 'node:module';
import { cpSync, copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const assetsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'assets');

// 1) livekit-client E2EE worker -> assets/livekit/
const WORKER_FILE = 'livekit-client.e2ee.worker.mjs';
const workerSrc = join(dirname(require.resolve('livekit-client')), WORKER_FILE);
const livekitDir = join(assetsDir, 'livekit');
mkdirSync(livekitDir, { recursive: true });
copyFileSync(workerSrc, join(livekitDir, WORKER_FILE));

// 2) @mediapipe/tasks-vision WASM -> assets/mediapipe/wasm/
// Resolve tasks-vision as @livekit/track-processors sees it, so the vendored wasm
// matches the version its FilesetResolver expects (handles the fork override too).
const trackProcessorsRequire = createRequire(require.resolve('@livekit/track-processors'));
const mediapipeWasmSrc = join(dirname(trackProcessorsRequire.resolve('@mediapipe/tasks-vision')), 'wasm');
cpSync(mediapipeWasmSrc, join(assetsDir, 'mediapipe', 'wasm'), { recursive: true });

// 3) emoji-picker-element-data -> assets/emoji/<meet language>.json
const EMOJI_DATA_LOCALES = {
	en: 'en',
	es: 'es',
	de: 'de',
	fr: 'fr',
	it: 'it',
	pt: 'pt',
	nl: 'nl',
	ja: 'ja',
	cn: 'zh',
	hi: 'hi'
};
const emojiDataDir = dirname(require.resolve('emoji-picker-element-data/package.json'));
const emojiDir = join(assetsDir, 'emoji');
mkdirSync(emojiDir, { recursive: true });

for (const [lang, dataLocale] of Object.entries(EMOJI_DATA_LOCALES)) {
	copyFileSync(join(emojiDataDir, dataLocale, 'cldr', 'data.json'), join(emojiDir, `${lang}.json`));
}

// 4) pdfjs-dist worker -> assets/pdfjs/
const pdfjsDir = join(assetsDir, 'pdfjs');
mkdirSync(pdfjsDir, { recursive: true });
copyFileSync(
	join(dirname(require.resolve('pdfjs-dist/package.json')), 'build', 'pdf.worker.min.mjs'),
	join(pdfjsDir, 'pdf.worker.min.mjs')
);

console.log('[livekit] Vendored E2EE worker + MediaPipe WASM + emoji data + pdf.js worker into src/assets/');
