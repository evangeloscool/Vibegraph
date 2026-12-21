import { choice, clamp, copyOf, n, num, str, type FilterDef } from '../_shared/kit';

/**
 * Selective Color: Adds or removes cyan, magenta, yellow and black ink in one colour range only (reds, blues, whites…), like Photoshop’s Selective Color.
 */
const effect: FilterDef = {
  id: 'selectiveColor',
  name: 'Selective Color',
  category: 'color',
  summary:
    'Adds or removes cyan, magenta, yellow and black ink in one colour range only (reds, blues, whites…), like Photoshop’s Selective Color.',
  keywords: ['selective color', 'cmyk', 'reds', 'skin tone', 'color range', 'fix colour', 'print'],
  related: ['replaceColor', 'channelMixer', 'colorBalance'],
  params: [
    choice(
      'range',
      'Colors',
      [
        ['reds', 'Reds'],
        ['yellows', 'Yellows'],
        ['greens', 'Greens'],
        ['cyans', 'Cyans'],
        ['blues', 'Blues'],
        ['magentas', 'Magentas'],
        ['whites', 'Whites'],
        ['neutrals', 'Neutrals'],
        ['blacks', 'Blacks'],
      ],
      'reds',
    ),
    n('cyan', 'Cyan', -100, 100, 0, { unit: '%' }),
    n('magenta', 'Magenta', -100, 100, 0, { unit: '%' }),
    n('yellow', 'Yellow', -100, 100, 0, { unit: '%' }),
    n('black', 'Black', -100, 100, 0, { unit: '%' }),
    choice(
      'method',
      'Method',
      [
        ['relative', 'Relative'],
        ['absolute', 'Absolute'],
      ],
      'relative',
    ),
  ],
  // Effects Wiki page: what it's good for, and how its preview is made
  wiki: {
    goodFor:
      'Precise colour fixes in one range, like warmer skin (reds) or deeper skies (blues), without touching the rest.',
    preview: {
      values: { range: 'blues', cyan: -100, magenta: 100, black: 10 },
      note: 'Blues: −100 cyan, +100 magenta, +10 black',
    },
  },
  run: (s, _w, _h, p) => {
    const range = str(p, 'range', 'reds');
    const ink = [num(p, 'cyan', 0) / 100, num(p, 'magenta', 0) / 100, num(p, 'yellow', 0) / 100];
    const k = num(p, 'black', 0) / 100;
    const relative = str(p, 'method', 'relative') === 'relative';
    const out = copyOf(s);
    for (let o = 0; o < s.length; o += 4) {
      const r = s[o],
        g = s[o + 1],
        b = s[o + 2];
      const mx = Math.max(r, g, b),
        mn = Math.min(r, g, b);
      const mid = r + g + b - mx - mn;
      let amt = 0;
      switch (range) {
        case 'reds':
          amt = r === mx ? mx - mid : 0;
          break;
        case 'greens':
          amt = g === mx ? mx - mid : 0;
          break;
        case 'blues':
          amt = b === mx ? mx - mid : 0;
          break;
        case 'cyans':
          amt = r === mn ? mid - mn : 0;
          break;
        case 'magentas':
          amt = g === mn ? mid - mn : 0;
          break;
        case 'yellows':
          amt = b === mn ? mid - mn : 0;
          break;
        case 'whites':
          amt = mn > 128 ? (mn - 128) * 2 : 0;
          break;
        case 'blacks':
          amt = mx < 128 ? (128 - mx) * 2 : 0;
          break;
        default:
          amt = clamp(255 - (Math.abs(mx - 127.5) + Math.abs(mn - 127.5)), 0, 255);
      }
      if (amt <= 0) continue;
      const a = amt / 255;
      for (let c = 0; c < 3; c++) {
        const ch = s[o + c];
        const t = ink[c] + k;
        // Positive ink takes light away from that channel
        out[o + c] = relative ? ch - (255 - ch) * t * a - ch * k * a * 0.5 : ch - 255 * t * a;
      }
    }
    return out;
  },
};

export default effect;
