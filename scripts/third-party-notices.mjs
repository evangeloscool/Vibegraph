// Writes THIRD_PARTY_NOTICES.txt: the licences of everything that ships in the app.
//   node scripts/third-party-notices.mjs
// - npm packages: only those actually bundled into the frontend (found by building into a temp folder)
// - Rust crates: those built into the Windows desktop app (cargo metadata)
// - code ported from other projects (listed in PORTED below)
// Run it before each release; the file is bundled with the installer (tauri.conf.json → bundle.resources).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LICENCE_FILE = /^(licen[cs]e|copying|notice)([-._].*)?$/i;

// Code ported (not installed) from other projects
const PORTED = [
  {
    name: 'psd-tools',
    url: 'https://github.com/psd-tools/psd-tools',
    note: 'Brightness / Contrast, Exposure, Posterize and Threshold maths (src/lib/layers/adjustLayers.ts)',
    licence: 'MIT',
    text: `MIT License

Copyright (c) 2019 Kota Yamaguchi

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
SOFTWARE.`,
  },
];

const licenceTexts = (dir) => {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => LICENCE_FILE.test(f) && fs.statSync(path.join(dir, f)).isFile())
    .sort()
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8').trim());
};

// --- npm: what the frontend build really pulls in ---------------------------------------------
async function npmPackages() {
  const { build } = await import('vite');
  const ids = new Set();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'vibegraph-notices-'));
  const collect = () => ({
    name: 'collect-modules',
    generateBundle() {
      for (const id of this.getModuleIds()) ids.add(id);
    },
  });
  try {
    await build({
      root,
      logLevel: 'error',
      build: { outDir: out, emptyOutDir: true, write: true },
      plugins: [collect()],
      // web workers (the AI selection model, photo merge) are bundled by their own build
      worker: { format: 'es', plugins: () => [collect()] },
    });
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
  const pkgs = new Map();
  for (const id of ids) {
    const p = id.replace(/\\/g, '/').replace(/^\0/, '').split('?')[0];
    const i = p.lastIndexOf('/node_modules/');
    if (i < 0) continue;
    const rest = p.slice(i + '/node_modules/'.length).split('/');
    const name = rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0];
    const dir = p.slice(0, i) + '/node_modules/' + name;
    if (pkgs.has(dir)) continue;
    const pj = path.join(dir, 'package.json');
    if (!fs.existsSync(pj)) continue;
    const meta = JSON.parse(fs.readFileSync(pj, 'utf8'));
    const licence =
      typeof meta.license === 'string'
        ? meta.license
        : (meta.license?.type ?? (meta.licenses ?? []).map((l) => l.type).join(' OR '));
    pkgs.set(dir, {
      name: meta.name ?? name,
      version: meta.version ?? '',
      licence: licence || 'see text',
      url: repoUrl(meta.repository) ?? meta.homepage ?? '',
      texts: licenceTexts(dir),
    });
  }
  return [...pkgs.values()];
}
const repoUrl = (r) => {
  const u = typeof r === 'string' ? r : r?.url;
  return u
    ? u
        .replace(/^git\+/, '')
        .replace(/\.git$/, '')
        .replace(/^git:\/\//, 'https://')
    : null;
};

// --- Rust: crates built into the Windows app ------------------------------------------------------
function rustCrates() {
  const json = execFileSync(
    'cargo',
    [
      'metadata',
      '--format-version',
      '1',
      '--filter-platform',
      'x86_64-pc-windows-msvc',
      '--manifest-path',
      path.join(root, 'src-tauri/Cargo.toml'),
    ],
    {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    },
  );
  const meta = JSON.parse(json);
  const byId = new Map(meta.packages.map((p) => [p.id, p]));
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  // walk normal (non-dev) dependencies from the app crate; build scripts' deps don't ship
  const seen = new Set();
  const stack = [meta.resolve.root];
  while (stack.length) {
    const id = stack.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    for (const d of nodes.get(id)?.deps ?? []) if (d.dep_kinds.some((k) => k.kind === null)) stack.push(d.pkg);
  }
  seen.delete(meta.resolve.root);
  return [...seen]
    .map((id) => byId.get(id))
    .filter((p) => p && p.source) // registry / git crates (not local workspace ones)
    .map((p) => {
      const dir = path.dirname(p.manifest_path);
      const texts = p.license_file
        ? [fs.readFileSync(path.join(dir, p.license_file), 'utf8').trim()]
        : licenceTexts(dir);
      return { name: p.name, version: p.version, licence: p.license ?? 'see text', url: p.repository ?? '', texts };
    });
}

// --- write -------------------------------------------------------------------------------------------
const line = '='.repeat(78);
const section = (title, items) =>
  `${line}\n${title}\n${line}\n\n` +
  items
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
    .map((p) => {
      const head = `${p.name}${p.version ? ' ' + p.version : ''} — ${p.licence}${p.url ? `\n${p.url}` : ''}${p.note ? `\n${p.note}` : ''}`;
      const body = p.texts?.length
        ? p.texts.join('\n\n- - -\n\n')
        : `(No licence file in the package; licence: ${p.licence}.)`;
      return `${'-'.repeat(78)}\n${head}\n${'-'.repeat(78)}\n\n${body}\n`;
    })
    .join('\n');

const npm = await npmPackages();
const rust = rustCrates();

// Packages that ship without a licence file: their licence as published in their source repository
const mit = (holder) => PORTED[0].text.replace('Copyright (c) 2019 Kota Yamaguchi', holder);
const bsd3 = (holder) => `BSD 3-Clause License

${holder}
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;
// the MPL-2.0 text, as shipped by another crate under the same licence
const mpl = [...rust]
  .find((p) => /MPL-2\.0/.test(p.licence) && p.texts.some((t) => t.includes('Mozilla Public License Version 2.0')))
  ?.texts.find((t) => t.includes('Mozilla Public License Version 2.0'));
const FALLBACK = {
  'onnxruntime-common': () => mit('Copyright (c) Microsoft Corporation'),
  'onnxruntime-web': () => mit('Copyright (c) Microsoft Corporation'),
  'alloc-stdlib': () => bsd3('Copyright (c) 2016 Dropbox, Inc.'),
  'webview2-com': () => mit('Copyright (c) 2021 Bill Avery'),
  'webview2-com-macros': () => mit('Copyright (c) 2021 Bill Avery'),
  'webview2-com-sys': () => mit('Copyright (c) 2021 Bill Avery'),
  selectors: () =>
    mpl
      ? `This crate is used unmodified under the Mozilla Public License 2.0. Its source code is available at\nhttps://github.com/servo/stylo (crates.io: https://crates.io/crates/selectors).\n\n${mpl}`
      : null,
};
for (const p of [...npm, ...rust]) {
  if (p.texts.length || !FALLBACK[p.name]) continue;
  const t = FALLBACK[p.name]();
  if (t) p.texts = [t];
}
// every MPL-2.0 crate: say where its source is (MPL 2.0 §3.2)
for (const p of rust)
  if (/MPL-2\.0/.test(p.licence) && p.name !== 'selectors')
    p.note = `Used unmodified under MPL-2.0; source: ${p.url || `https://crates.io/crates/${p.name}`}`;
const header = `Vibegraph — third-party notices

Vibegraph includes software from the projects below. Each is used under its own licence,
reproduced here as its terms require.

Optional model downloads (Apache License 2.0, ONNX Community conversions)
EdgeTAM - Meta and collaborators - https://huggingface.co/onnx-community/EdgeTAM-ONNX
Depth Anything V2 Small - Depth Anything team - https://huggingface.co/onnx-community/depth-anything-v2-small

The matching Vibegraph source ZIP includes third-party/rawler-0.8.0.crate
and instructions in README.md for rebuilding with a modified library.
`;
const text = [
  header,
  section(
    'Code ported from other projects',
    PORTED.map((p) => ({ ...p, version: '', texts: [p.text] })),
  ),
  section(`JavaScript packages bundled into the app (${npm.length})`, npm),
  section(`Rust crates built into the desktop app (${rust.length})`, rust),
].join('\n');
fs.writeFileSync(path.join(root, 'THIRD_PARTY_NOTICES.txt'), text.replace(/\r\n/g, '\n'));
const missing = [...npm, ...rust].filter((p) => !p.texts.length);
console.log(
  `THIRD_PARTY_NOTICES.txt: ${PORTED.length} ported, ${npm.length} npm, ${rust.length} crates; ${missing.length} without a licence file`,
);
for (const p of missing) console.log(`  no licence file: ${p.name} ${p.version} (${p.licence})`);
