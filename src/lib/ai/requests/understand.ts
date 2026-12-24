/** Reading a typed request: the colour, target and kind of edit it names. */
import type { EditCategory } from '../../openui/objectConsoles';
import { COLOR_KEYWORDS } from '../gradient';

export function findNamedColor(q: string): { name: string; hex: string } | null {
  for (const [name, hex] of Object.entries(COLOR_KEYWORDS)) {
    if (new RegExp(`\\b${name}\\b`, 'i').test(q)) {
      return { name, hex };
    }
  }
  return null;
}

export function inferEditCategory(instruction: string): {
  category: EditCategory;
  color?: { name: string; hex: string };
} {
  const q = instruction.toLowerCase();
  const color = findNamedColor(q);
  if (color && !/\b(sky|sunset|character|hat|person|wall|marble|tokyo|background)\b/i.test(q)) {
    return { category: 'color', color };
  }
  if (color && /\b(change|turn|make|tint|paint|recolor)\b/i.test(q) && !/\b(wear|add|put on)\b/i.test(q)) {
    return { category: 'color', color };
  }
  if (/\b(instead of|label|subtitle|headline|text|wording)\b/i.test(q)) {
    return { category: 'label' };
  }
  if (/\b(remove|erase|delete|clean up)\b/i.test(q)) {
    return { category: 'removal' };
  }
  if (/\b(background|backdrop|marble|tokyo|cyclorama|plaster|terracotta)\b/i.test(q)) {
    return { category: 'backdrop' };
  }
  if (/\b(add|wear|put|character|hat|person|sunglasses|shadow|rays|haze|droplets|flowers|tree)\b/i.test(q)) {
    return { category: 'addition' };
  }
  if (/\b(light|relight|bright|dark|moody|warm|cool|blur|bokeh|contrast|cinematic)\b/i.test(q)) {
    return { category: 'atmosphere' };
  }
  return { category: 'general' };
}

/**
 * The target, and what to leave out, in requests like "make the petals green" or "separate the hair
 * from the head".
 */
export function extractTargetAndExclude(
  raw: string,
  colorName?: string,
): { target: string | null; exclude: string | null } {
  let s = raw.trim().toLowerCase();
  // Capture optional "from (the) <exclude>" clause before stripping
  let exclude: string | null = null;
  const fromMatch = s.match(
    /\bfrom\s+(?:the\s+|her\s+|his\s+|their\s+)?([a-z][a-z\s]{1,24}?)(?=\s*(?:\/|,|as\b|into\b|onto\b|to\b|and\b|mask\b|$))/i,
  );
  if (fromMatch?.[1]) {
    exclude = fromMatch[1].trim();
  }
  // Cut at slash or trailing layer/mask clauses
  s = s.split('/')[0].trim();
  s = s.replace(/\s+\b(from|as|into|onto|on|to)\s+.*$/i, '');
  // Leading verbs ("seperate" is a common typo)
  s = s.replace(
    /^(please\s+)?(make|turn|change|recolor|color|colour|tint|paint|mask|select|isolate|separate|seperate|cut\s*out|extract|lift|detach|highlight|darken|brighten|lighten|blur|sharpen|desaturate|saturate)\s+/i,
    '',
  );
  // Strip trailing color / tone adjectives
  if (colorName) {
    s = s.replace(new RegExp(`\\s+(to\\s+|into\\s+)?${colorName}\\b.*$`, 'i'), '');
  }
  s = s.replace(
    /\s+(darker|brighter|lighter|warmer|cooler|blurry|blurred|blur|sharper|desaturated|saturated|vibrant|black and white|b&w|monochrome|green|red|blue|yellow|pink|purple|orange|gold|white|black|grey|gray|cyan|teal|violet|crimson|navy|emerald|amber|rose|magenta|brown|silver|around|out)\b.*$/i,
    '',
  );
  s = s.replace(/^(the|her|his|their|my|this|that|all|every)\s+/i, '').trim();
  // Reject vague pronouns or whole-photo words
  if (!s || s.length < 2 || /^(it|this|that|photo|image|picture|everything|all|whole photo)$/i.test(s)) {
    return { target: null, exclude };
  }
  return { target: s, exclude };
}
