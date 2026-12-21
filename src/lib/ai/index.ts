/**
 * Vibegraph's AI, split by job. Import from here.
 *
 *   runtime.ts       desktop-app check, .env keys, string helpers
 *   panels.ts        the generative sidebar: AI turns, streaming panels, built-in fallbacks
 *   objectLabels.ts  names clicked objects (and spots worn clothing)
 *   directEdits.ts   typed requests and suggestion cards
 *   imageModels.ts   Nano Banana and other image-generating calls
 */
export { hydrateEnvironment, isTauriRuntime } from './runtime';
export {
  generateOpenUIConsole,
  openPanelConsole,
  openToolConsole,
  selectObjectAndStreamUI,
  showTurn,
  stopPanel,
  streamBuiltinConsole,
  streamProgram,
} from './panels';
export { autoLabelClickedObject } from './objectLabels';
export { executeDirectEdit, executeSuggestionCard, handleUserIntent } from './directEdits';
export { executeModelPass, nanoBananaRaw } from './imageModels';
