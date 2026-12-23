/**
 * The tools the agent can use. Each tool does what a person could do in the app and reports what came of it.
 * They live in tools/, grouped by what they work on, each with its description. tools/manifest.ts puts them together.
 */
import { aiCursor } from './aiCursor.svelte';
import { editorCommand } from './editorCommands';
import { toolGroups } from './tools/manifest';
import type { ToolExecContext, ToolExecResult, ToolGroup } from './tools/types';

export { isolatedPreview } from './layerPixels';
export { captureStudioState, documentParts } from './tools/state';

let all: ToolGroup | null = null;
const tools = (): ToolGroup => (all ??= Object.assign({}, ...toolGroups().map((g) => g.tools)));

/** Runs one tool the agent chose. */
export async function executeStudioTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  ctx: ToolExecContext,
): Promise<ToolExecResult> {
  const args = rawArgs ?? {};
  if (ctx.signal.aborted) return { ok: false, summary: 'Aborted' };
  aiCursor.setThought(ctx.thought);

  const native = await editorCommand(toolName, args, ctx);
  if (native) return native;
  if (ctx.signal.aborted) return { ok: false, summary: 'Aborted' };
  if (!Object.hasOwn(tools(), toolName)) return { ok: false, summary: `Unknown tool "${toolName}"` };
  return tools()[toolName].run(args, ctx, executeStudioTool);
}
