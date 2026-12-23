export interface ToolExecContext {
  signal: { aborted: boolean };
  thought: string;
  checkpointId?: string;
  batchIds?: string[];
  panelTint?: string;
  deferPanelReview?: boolean;
}

export interface ToolExecResult {
  ok: boolean;
  summary: string;
  /** Which controls to show afterwards. */
  focusHint?: 'layer' | 'mask' | 'photo' | 'export' | 'panel' | 'none';
  /** The whole photo's light and colour were changed. */
  mutatedGlobalPhoto?: boolean;
  /** The layer made or changed. */
  layerId?: string;
}

/** Runs another tool by name, for tools that build on one. */
export type RunTool = (name: string, args: Record<string, unknown>, ctx: ToolExecContext) => Promise<ToolExecResult>;

/** What the agent is told about a tool. */
export interface ToolInfo {
  /** What it does and when to use it. */
  about: string;
  /** The JSON it takes. */
  args: string;
  /** Advice on using the arguments well. */
  notes?: string;
}

/** A tool and its description, in one place: a tool the agent doesn't know about can't be written. */
export interface AgentTool extends ToolInfo {
  run(args: Record<string, unknown>, ctx: ToolExecContext, run: RunTool): Promise<ToolExecResult>;
}

/** Tools by the name the agent calls them. */
export type ToolGroup = Record<string, AgentTool>;
