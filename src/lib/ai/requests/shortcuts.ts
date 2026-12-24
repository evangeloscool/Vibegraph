/**
 * Requests the app can answer at once, without the AI: "undo", "rotate 90", "export as png".
 * Only when that is ALL the request says. "Rotate the star and darken the sky" is work for the agent: a word that
 * happens to be in a sentence says nothing about what the user wants.
 */
export type Shortcut =
  | { do: 'export'; format: 'png' | 'jpg' | 'webp' | 'psd' | null }
  | { do: 'exportFor'; use: ExportUse }
  | { do: 'rotate'; degrees: 90 | -90; named: boolean }
  | { do: 'flip'; vertical: boolean; named: boolean }
  | { do: 'rulers'; show: boolean | null }
  | { do: 'save' | 'undo' | 'redo' | 'reset' | 'autoTone' | 'split' | 'zoomFit' };

export type ExportUse = 'story' | 'instagram' | 'youtube' | 'print' | 'options' | 'web';

const PHOTO = '(?:photo|picture|image|canvas)';
/** "the photo", "my whole picture", "it", or nothing. */
const IT = `(?: (?:it|this|(?:(?:the|this|my) )?(?:(?:whole|entire|full) )?${PHOTO}))?`;
const whole = (pattern: string) => new RegExp(`^(?:${pattern})$`);

const EXPORT = whole(
  `(?:export|download|save)${IT}(?: (?:as|to|in))?(?: an?)?(?: (png|jpe?g|webp|psd))?(?: (?:file|${PHOTO}))?`,
);
const USES: [ExportUse, string][] = [
  ['story', '(?:instagram |ig |insta )?(?:story|stories|reels?)|tiktok'],
  ['instagram', 'instagram|ig|insta'],
  ['youtube', '(?:youtube|yt)(?: thumbnail)?'],
  ['print', 'print(?:ing)?|(?:a )?poster'],
  ['web', '(?:the )?web|(?:my |a )?website|social(?: media)?|twitter|x|linkedin'],
];
const EXPORT_FOR = USES.map(
  ([use, name]) =>
    [
      use,
      whole(
        `(?:(?:prep|prepare|export|format|deliver|save)${IT}|(?:make|get)${IT} ready|ready) (?:for|to) (?:an? )?(?:${name})(?: (?:post|feed|export))?`,
      ),
    ] as const,
);
const LEFT = '(?:to the )?left|counter ?-?clockwise|ccw|-90';
const ROTATE = whole(
  `(?:rotate|turn)${IT}(?: by)?(?: (-?90))?(?: ?(?:°|deg|degrees))?(?: (${LEFT}|(?:to the )?right|clockwise|cw))?`,
);
const FLIP = whole(`(?:flip|mirror)${IT}(?: (horizontal|horizontally|vertical|vertically|upside down|left to right))?`);
const NAMES_PHOTO = new RegExp(`\\b${PHOTO}\\b`);

/** Lower case, without politeness and closing punctuation. */
const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '')
    .replace(/^(?:please |can you |could you |now )+/, '')
    .replace(/,? (?:please|now|thanks|thank you)$/, '')
    .trim();

export function parseShortcut(text: string): Shortcut | null {
  const q = plain(text);
  if (whole('save(?: (?:the |my )?(?:project|file))?').test(q)) return { do: 'save' };
  if (whole('undo(?: (?:it|that|this|(?:the |my )?last (?:edit|step|change|one|thing)))?').test(q))
    return { do: 'undo' };
  if (whole('redo(?: (?:it|that|this|(?:the |my )?last (?:edit|step|change|one|thing)))?').test(q))
    return { do: 'redo' };
  if (whole(`reset(?: (?:all|everything|(?:all )?(?:the |my )?edits)|${IT})?`).test(q)) return { do: 'reset' };
  if (whole(`(?:apply |do |run |use )?(?:an? )?auto[ -]?(?:tone|enhance|fix)${IT}`).test(q)) return { do: 'autoTone' };
  if (whole('(?:(?:show|hide|toggle) )?(?:the )?(?:split view|before and after)|toggle split').test(q))
    return { do: 'split' };
  if (whole('(?:reset (?:the )?zoom|(?:zoom to )?fit(?: to)?(?: the)? screen|zoom (?:to )?fit)').test(q))
    return { do: 'zoomFit' };

  const rulers = q.match(whole('(?:(show|hide|toggle) )?(?:the )?rulers'));
  if (rulers) return { do: 'rulers', show: rulers[1] === 'show' ? true : rulers[1] === 'hide' ? false : null };

  if (whole('(?:show |open )?(?:the )?export (?:options|settings|menu|card)').test(q))
    return { do: 'exportFor', use: 'options' };
  for (const [use, pattern] of EXPORT_FOR) if (pattern.test(q)) return { do: 'exportFor', use };
  const file = q.match(EXPORT);
  if (file) {
    const format = file[1]?.replace('jpeg', 'jpg') as 'png' | 'jpg' | 'webp' | 'psd' | undefined;
    return { do: 'export', format: format ?? null };
  }

  const rotate = q.match(ROTATE);
  if (rotate) {
    // "Turn it" alone asks for something else, and "rotate -90 right" contradicts itself
    if (q.startsWith('turn') && !rotate[1] && !rotate[2]) return null;
    const left = rotate[1] === '-90' || new RegExp(`^(?:${LEFT})$`).test(rotate[2] ?? '');
    return { do: 'rotate', degrees: left ? -90 : 90, named: NAMES_PHOTO.test(q) };
  }
  const flip = q.match(FLIP);
  if (flip) return { do: 'flip', vertical: /^(?:vertical|upside)/.test(flip[1] ?? ''), named: NAMES_PHOTO.test(q) };
  return null;
}

/** "Put my logo on the van": the user has a picture of their own to place, and has to choose the file. */
export function placesOwnPicture(text: string): boolean {
  return (
    whole(
      '(?:place|project|put|paste|stick|add) (?:my(?: own)?|an? (?:uploaded|local)|the uploaded) (?:photo|picture|image|logo|artwork|graphic|poster)(?: (?:on|onto|to|in|into|over)(?: (?!and |then )[^\\s,;]+){1,8})?',
    ).test(plain(text)) && !/(?:,|;| and | then )/.test(plain(text))
  );
}
