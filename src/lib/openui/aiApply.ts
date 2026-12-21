import { studio } from '../studio.svelte';
import { aiCursor } from '../ai/aiCursor.svelte';

/**
 * AI-chosen values in a generated console are applied exactly once per console run
 * (studio.openuiRunId), after streaming finishes. Re-mounting a card (collapse/expand)
 * or re-rendering never overwrites what the user has since changed.
 */
const claimed = new Set<string>();
const suppressedRuns = new Set<number>();

/** The next panel only shows its values: they are already applied. */
export function suppressAiAutoApplyForNextRun() {
  suppressedRuns.add(studio.openuiRunId + 1);
  for (const id of suppressedRuns) {
    if (id < studio.openuiRunId - 40) suppressedRuns.delete(id);
  }
}

export function claimAiApply(key: string): boolean {
  if (studio.reviewingPanel || suppressedRuns.has(studio.openuiRunId)) return false;
  const k = `${studio.openuiRunId}|${key}`;
  if (claimed.has(k)) return false;
  if (claimed.size > 600) claimed.clear();
  claimed.add(k);
  return true;
}

let snapTimer: ReturnType<typeof setTimeout> | null = null;

/** Several cards applying AI values at once become one undo step. */
export function scheduleAiSnapshot(label = 'AI settings') {
  const photo = studio.uploadedImageUrl;
  const revision = studio.historyRevision;
  if (snapTimer) clearTimeout(snapTimer);
  snapTimer = setTimeout(function commit() {
    if (photo !== studio.uploadedImageUrl || revision !== studio.historyRevision) return;
    if (aiCursor.animating) {
      snapTimer = setTimeout(commit, 60);
      return;
    }
    snapTimer = null;
    studio.pushSnapshot(label);
  }, 80);
}
