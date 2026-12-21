/** Makes text safe inside a quoted OpenUI string. */
export const escapeText = (text: string) =>
  text
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
