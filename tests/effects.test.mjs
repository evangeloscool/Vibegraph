// Every effect runs on the photo, a selection and the background, at default, lowest and highest settings.
// None may touch pixels outside its target.
import { build } from 'esbuild';
globalThis.ImageData = class {
  constructor(data, width, height) {
    Object.assign(this, { data, width, height });
  }
};
const b = await build({
  stdin: {
    contents: "export * from './src/lib/effects/filters';export * from './src/lib/color/lut';",
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const { FILTER_DEFS, applyFilterStack, builtInLuts, addLut } = await import(
  'data:text/javascript;base64,' + Buffer.from(b.outputFiles[0].contents).toString('base64')
);
const w = 96,
  h = 72;
const input = Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) =>
  i % 4 === 3 ? 255 : (i * 17 + Math.floor(i / 384) * 31) % 256,
);
const lut = builtInLuts()[0];
addLut(lut);
let failures = 0;
const warm = Uint8ClampedArray.from(input, (v, i) => (i % 4 === 3 ? 255 : [195, 137, 108][i % 4] + (v % 39)));
const rows = [];
for (const def of Object.values(FILTER_DEFS)) {
  const pixels = ['autoWhiteBalance', 'skinSmoothing', 'matchColor'].includes(def.id) ? warm : input;
  const issues = [];
  let changes = 0;
  for (const variant of ['default', 'min', 'max'])
    for (const target of ['photo', 'object', 'background', 'missing']) {
      const params = def.id === 'matchColor' ? { neutralize: 'on' } : {};
      for (const p of def.params) if (p.type === 'number' && variant !== 'default') params[p.key] = p[variant];
      const inside = (i) => i % w < w / 2;
      let out;
      const ctx = {
        canvas: { width: w, height: h },
        getImageData: () => new ImageData(pixels.slice(), w, h),
        putImageData: (r) => (out = r.data),
      };
      try {
        applyFilterStack(
          ctx,
          { x: 0, y: 0, w, h },
          [
            {
              tool: def.id,
              lutId: def.id === 'lut' ? lut.id : undefined,
              params,
              enabled: true,
              opacity: 100,
              target: target === 'missing' ? 'object' : target,
              objectId: 'qa',
            },
          ],
          {
            scale: 1,
            maskFor: () =>
              target === 'missing'
                ? null
                : Float32Array.from({ length: w * h }, (_, i) => Number(inside(i) === (target === 'object'))),
          },
        );
        if (out.length !== input.length) throw Error('wrong size');
        let count = 0;
        for (let i = 0; i < out.length; i++)
          if (out[i] !== pixels[i]) {
            if (target === 'missing' || (target !== 'photo' && inside(i >> 2) !== (target === 'object')))
              throw Error('scope leak');
            count++;
          }
        if (count) changes++;
        else if (target !== 'missing') issues.push(variant + ' ' + target + ' unchanged');
      } catch (e) {
        failures++;
        issues.push(e.message);
      }
    }
  rows.push([def.id, changes, [...new Set(issues)].join('; ')]);
}
for (const [id, changes, issues] of rows) if (!changes || /leak|defined|size/.test(issues)) console.log(id, issues);

if (failures || rows.some((r) => !r[1])) process.exitCode = 1;
