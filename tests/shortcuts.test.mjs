// Which requests the app answers itself, and which go to the agent.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { outputFiles } = await build({
  entryPoints: ['src/lib/ai/requests/shortcuts.ts'],
  bundle: true,
  format: 'esm',
  write: false,
});
const { parseShortcut, placesOwnPicture } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

test('plain commands run at once', () => {
  const expected = {
    undo: { do: 'undo' },
    'Undo that, please': { do: 'undo' },
    'undo the last edit': { do: 'undo' },
    redo: { do: 'redo' },
    save: { do: 'save' },
    'save project': { do: 'save' },
    reset: { do: 'reset' },
    'reset all': { do: 'reset' },
    'reset photo': { do: 'reset' },
    'reset edits': { do: 'reset' },
    'auto tone': { do: 'autoTone' },
    'auto enhance the whole photo': { do: 'autoTone' },
    'before and after': { do: 'split' },
    'toggle split': { do: 'split' },
    'fit to screen': { do: 'zoomFit' },
    'reset zoom': { do: 'zoomFit' },
    rulers: { do: 'rulers', show: null },
    'hide rulers': { do: 'rulers', show: false },
    export: { do: 'export', format: null },
    'Export as PNG': { do: 'export', format: 'png' },
    'save as jpeg': { do: 'export', format: 'jpg' },
    'download the photo as webp': { do: 'export', format: 'webp' },
    'export to psd': { do: 'export', format: 'psd' },
    'prep for instagram': { do: 'exportFor', use: 'instagram' },
    'export for print': { do: 'exportFor', use: 'print' },
    'make it ready for an instagram story': { do: 'exportFor', use: 'story' },
    'export settings': { do: 'exportFor', use: 'options' },
    rotate: { do: 'rotate', degrees: 90, named: false },
    'rotate 90': { do: 'rotate', degrees: 90, named: false },
    'Please rotate the photo to the left.': { do: 'rotate', degrees: -90, named: true },
    'rotate -90 degrees': { do: 'rotate', degrees: -90, named: false },
    'rotate counterclockwise': { do: 'rotate', degrees: -90, named: false },
    'turn it clockwise': { do: 'rotate', degrees: 90, named: false },
    flip: { do: 'flip', vertical: false, named: false },
    'flip vertically': { do: 'flip', vertical: true, named: false },
    'flip my photo horizontally': { do: 'flip', vertical: false, named: true },
  };
  for (const [text, command] of Object.entries(expected)) assert.deepEqual(parseShortcut(text), command, text);
});

test('a sentence that only contains such a word goes to the agent', () => {
  for (const text of [
    'rotate the star and darken the sky',
    'rotate the text 10 degrees',
    'rotate 45',
    'flip the logo',
    'flip the bird horizontally',
    'undo the blur',
    'undo the crop but keep the title',
    'darken the sky and export for print',
    'export the woman as png',
    'add a title that says Export',
    'write "undo" on the wall',
    'remove the rulers from the desk',
    'auto tone the face',
    'reset the brightness of the car',
    'make it look ready for a story about the sea',
    'format the x on the sign',
    'turn it blue',
    'turn it',
    'turn the photo into a poster',
    'save the dog from the shadow',
    'show the before and after of the sky as a collage',
  ])
    assert.equal(parseShortcut(text), null, text);
});

test('only a request to place the user’s own picture asks for a file', () => {
  for (const text of ['put my logo on the van', 'Add my picture', 'place an uploaded poster on the brick wall'])
    assert.ok(placesOwnPicture(text), text);
  for (const text of [
    'add a title to my photo',
    'put a hat on the dog in my picture',
    'add my logo on the van and darken the sky',
    'put more light in my photo',
  ])
    assert.ok(!placesOwnPicture(text), text);
});
