/** All the agent's tools, and the part of its prompt that describes them. Both come from the tools themselves. */
import { describeToolsForPrompt } from '../../effects/filters';
import { catalogueText } from '../../wiki/forAi';
import { loopTools } from '../agent/loopTools';
import { editorTools } from '../editorCommands';
import { catalogueTools } from './catalogue';
import { documentTools } from './document';
import { layerTools } from './layers';
import { lightTools } from './light';
import { maskTools } from './masks';
import { objectTools } from './objects';
import { penTools } from './pen';
import { selectObjectTools } from './selectObject';
import { textTools } from './text';
import type { ToolGroup, ToolInfo } from './types';

type Group = { title: string; about?: string; tools: ToolGroup };

let groups: Group[] | null = null;
/**
 * In the order the agent reads them. A tool added to any of these files is described and can be used.
 * Put together when first needed: the tools and the app import each other, so not all are there at load time.
 */
export const toolGroups = (): Group[] =>
  (groups ??= [
    { title: 'LIGHT, COLOUR AND EFFECTS', tools: lightTools },
    {
      title: 'MASKING',
      about:
        'All of them make or change the same kind of mask. "op" is "new" (default), "add", "subtract" or "intersect" with the selected mask, so any tool can repair what another one made.',
      tools: { ...selectObjectTools, ...maskTools, ...penTools },
    },
    { title: 'LAYERS', tools: layerTools },
    { title: 'TEXT AND GRAPHICS', tools: textTools },
    { title: 'OBJECTS AND PICTURES', tools: objectTools },
    { title: 'DOCUMENT', tools: documentTools },
    { title: 'CATALOGUE', tools: catalogueTools },
  ]);

const describe = (tools: Record<string, ToolInfo>) =>
  Object.entries(tools)
    .map(([name, t]) =>
      [name, ...`${t.about}\nargs: ${t.args}${t.notes ? `\n${t.notes}` : ''}`.split('\n').map((l) => `   ${l}`)].join(
        '\n',
      ),
    )
    .join('\n\n');

let manifest = '';
export function toolManifest(): string {
  manifest ||= [
    'AVAILABLE VIBEGRAPH TOOLS',
    'Every tool that works on the selected mask also takes maskId ("M2"): that mask is selected first, so no separate manage_mask call is needed.',
    ...toolGroups().map((g) => `== ${g.title}${g.about ? `. ${g.about}` : ''}\n${describe(g.tools)}`),
    `== NATIVE EDITOR ACTIONS. Coordinates are normalized 0..1 on the uncropped photo, origin top left. Use actual IDs from state.\n${describe(editorTools)}`,
    `== THE RUN ITSELF\n${describe(loopTools)}`,
    `EFFECTS (for apply_effect):\n${describeToolsForPrompt()}`,
    `CATALOGUE. Everything else the app has, by id. Look details up with look_up, open one for the user with open_feature, use a look: or curve: with apply_look.\n${catalogueText()}`,
  ].join('\n\n');
  return manifest;
}
