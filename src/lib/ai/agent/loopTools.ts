/** What the agent can ask of the loop itself (studioAgent.ts), beside the tools that edit. */
import type { ToolInfo } from '../tools/types';

export const loopTools: Record<string, ToolInfo> = {
  look_closer: {
    about:
      'Changes nothing. Shows that part of the photo enlarged as IMAGE 2 next turn. Use it before drawing anything that is small in the photo, and to inspect a doubtful edge.',
    args: '{ x0, y0, x1, y1, frame?: "view" }',
  },
  preview_looks: {
    about:
      'Shows three interactive previews of looks without changing the photo. When the user wants to see looks or variations to choose from.',
    args: '{ looks: [{ name: string, values: { warmth?, contrast?, shadows?, exposure?, highlights?, vibrance?, saturation? } }] }',
  },
  manual_heal: {
    about: 'Hands the healing brush to the user, for blemishes they want to click themselves.',
    args: '{}',
  },
  request_controls: {
    about: 'Answers with controls in the sidebar instead of an edit: for questions and requests for sliders.',
    args: '{}',
  },
  ask_user: {
    about:
      'Asks the user one short question, shown as buttons above the chat bar, and waits. They can also type an answer. Only when the request can mean clearly different things, the photo and the conversation do not settle it, and a wrong guess would waste their time: two doors and "the door", a name you cannot find. Never for taste, amounts or permission: decide those yourself.',
    args: '{ question: string, options: string[] }',
    notes: 'Two to four options, each a complete answer in 1 to 5 words and in the language of the user.',
  },
  answer: {
    about:
      'Replies in the chat without editing anything, and ends the request. For questions about the photo, the app or what you did, for advice, and for talk that asks for no edit.',
    args: '{ text: string }',
    notes:
      'One to three short sentences, in the language of the user. Asked for advice ("what would you improve?"), name what you see in this photo that could be better, and send each point as one of your suggestions, so the user can click it.',
  },
  no_matching_tool: {
    about:
      'No tool here can make this visual edit. Starts the image model, so it costs money. Never to remove or add a thing.',
    args: '{ prompt: string }',
  },
  finish: {
    about:
      "Call ONLY after visually inspecting the latest live canvas snapshot and confirming the user's request looks clean, visible, accurate, and complete!",
    args: '{ openuiFocus: "layer"|"mask"|"photo"|"export"|"panel"|"none" }',
  },
};

/** Looking things up and asking is not editing: a request with only these has changed nothing yet. */
export const NO_EDIT = new Set(['look_closer', 'look_up', 'ask_user']);
