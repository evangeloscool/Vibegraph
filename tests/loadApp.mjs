import { build, transform } from 'esbuild';
import { compileModule } from 'svelte/compiler';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// What the app expects of a browser when it loads
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {} } });
globalThis.window ??= globalThis;

/** Bundles app code, runes included, so the real modules can run here. Components are left out. */
export async function load(contents) {
  const { outputFiles } = await build({
    stdin: { contents, loader: 'ts', resolveDir: process.cwd() + '/src/lib' },
    bundle: true,
    format: 'esm',
    write: false,
    platform: 'browser',
    logLevel: 'error',
    define: { 'import.meta.url': '"http://app.test/"', 'import.meta.env': '{}' },
    plugins: [
      {
        name: 'runes',
        setup(b) {
          b.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
            const { code } = await transform(readFileSync(path, 'utf8'), { loader: 'ts', target: 'esnext' });
            return { contents: compileModule(code, { filename: path, generate: 'client' }).js.code, loader: 'js' };
          });
          // Only what a component says about itself: the shape of its props
          b.onLoad({ filter: /\.svelte$/ }, ({ path }) => {
            const [, own] = readFileSync(path, 'utf8').match(/<script module lang="ts">([\s\S]*?)<\/script>/) ?? [];
            return { contents: `${own ?? ''}\nexport default () => {};`, loader: 'ts' };
          });
        },
      },
    ],
  });
  // From a file, so that an error shows a line and not the whole bundle
  const dir = mkdtempSync(join(tmpdir(), 'vibegraph-test-'));
  try {
    const file = join(dir, 'app.mjs');
    writeFileSync(file, outputFiles[0].contents);
    return await import(pathToFileURL(file).href);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
