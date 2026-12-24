const path = require('path');
const { execSync } = require('child_process');

const browserDir = path.resolve(__dirname, '..', 'dist', 'wc', 'browser');
const entry = path.join(browserDir, 'main.js');
// The heavy Angular app, emitted as ESM: the loader `import()`s it on first use,
// and direct-import hosts can load it too. Needs CORS (added on the backend
// route). See src/main.loader.ts + deploy-to-backend.js + server.ts.
const outEsm = path.resolve(__dirname, '..', 'dist', 'openvidu-meet-wc.esm.js');
// Tiny lazy loader served at the stable url; it `import()`s the ESM
// above on first use. Built straight from TS source (no Angular), so it is a
// few KB. See src/main.loader.ts + server.ts.
const wcRoot = path.resolve(__dirname, '..');
const loaderEntry = path.join(wcRoot, 'src', 'main.loader.ts');
const outLoader = path.resolve(__dirname, '..', 'dist', 'openvidu-meet-loader.js');

const fs = require('fs');
const { compileEntryWhileStreaming } = require('./eager-entry');

if (!fs.existsSync(entry)) {
  console.error('[concat-wc] dist/wc/browser/main.js not found. Run the Angular build first.');
  process.exit(1);
}

// Find esbuild — prefer workspace root so we don't need it as an explicit dep
const findEsbuild = () => {
  const candidates = [
    path.resolve(__dirname, '..', 'node_modules', 'esbuild'),
    path.resolve(__dirname, '..', '..', '..', '..', 'node_modules', 'esbuild'),
    path.resolve(__dirname, '..', '..', '..', '..', '..', 'node_modules', 'esbuild'),
  ];
  return candidates.find((c) => fs.existsSync(c)) ?? null;
};

const esbuildPath = findEsbuild();
if (!esbuildPath) {
  console.error('[concat-wc] esbuild not found. Run pnpm install at the workspace root.');
  process.exit(1);
}

const esbuild = require(esbuildPath);
const minify = !process.env.WC_DEV;

const build = async () => {
  await Promise.all([
    // ESM: a single self-contained module importable via `import()` (the loader
    // loads it).
    esbuild.build({
      entryPoints: [entry],
      bundle: true,
      format: 'esm',
      minify,
      // Resolve sibling chunk files from the same browser dir
      absWorkingDir: browserDir,
      // Allow top-level await (used by Angular)
      supported: { 'top-level-await': true },
      // A module script is always decoded as UTF-8, so its text needs no \uXXXX escapes
      charset: 'utf8',
      logLevel: 'warning',
      outfile: outEsm,
    }),
    // Loader: tiny IIFE built from TS source. Its runtime `import(<esm url>)` is
    // left as a native dynamic import (the url is only known at runtime).
    esbuild.build({
      entryPoints: [loaderEntry],
      bundle: true,
      format: 'iife',
      minify: true,
      absWorkingDir: wcRoot,
      outfile: outLoader,
      logLevel: 'warning',
    }),
  ]);

  if (minify) {
    fs.writeFileSync(outEsm, compileEntryWhileStreaming(fs.readFileSync(outEsm, 'utf8')));
  }

  const rel = (p) => path.relative(path.resolve(__dirname, '..'), p);
  console.log('[concat-wc] wrote', rel(outEsm));
  console.log('[concat-wc] wrote', rel(outLoader));

  // Copy runtime assets (sounds, backgrounds, images, layouts, livekit worker)
  // from the WC build output to dist/assets/ so they are distributed alongside
  // the WC bundle.
  const assetsSrc = path.join(browserDir, 'assets');
  const assetsDst = path.resolve(__dirname, '..', 'dist', 'assets');

  if (fs.existsSync(assetsSrc)) {
    fs.cpSync(assetsSrc, assetsDst, { recursive: true, force: true });
    console.log('[concat-wc] copied assets →', path.relative(path.resolve(__dirname, '..'), assetsDst));
  }
};

(async () => {
  try {
    await build();
  } catch (err) {
    console.error('[concat-wc] esbuild failed:', err.message);
    process.exit(1);
  }
})();
