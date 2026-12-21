// Backstop when the planner misreads a copy as a request to synthesize a fresh asset.
export function requestsObjectCopy(goal: string): boolean {
  return (
    /\b(?:copy|duplicate|clone)\b.{0,80}\b(?:other side|opposite side|left|right|over there)\b/iu.test(goal) ||
    /\b(?:add|place|put|paste|repeat)\b.{0,25}\b(?:the )?(?:exact )?same\b(?!\s+(?:style|colour|color|lighting|size|look|design|background)\b).{0,80}\b(?:other side|opposite side|left|right|over there)\b/iu.test(
      goal,
    ) ||
    /(?:ίδι[οαη]|ιδι[οαη]|αντ[ίι]γραφ).{0,70}(?:[άα]λλη πλευρ|[άα]λλη μερι|αριστερ|δεξι)/iu.test(goal)
  );
}

// The simple command is available even without a remote model. Leave named subjects and compound instructions to the planner.
export function layerBackgroundRequest(text: string) {
  return /^(?:please\s+)?(?:remove|delete|erase|clear|cut out)\s+(?:the\s+|its\s+)?(?:background|bg)(?:\s+(?:from|of|on|in)\s+(?:(?:the|my|this|that|current|selected|active|grabbed|pasted|magic grab)\s+)*(?:layer|object|cutout|image|selection|asset|item|it))?(?:\s+only)?[.!?]*$/i.test(
    text.trim(),
  );
}

export function hasInstruction(input: string): boolean {
  return /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(input);
}

/** The planner decides whether an edit requires synthesis, in the user's language. */
export function resolveEditAction(action: string, args: Record<string, unknown>, goal: string, masked: boolean) {
  if (action !== 'no_matching_tool' && action !== 'generative_image_edit') return { action, args };
  const prompt = typeof args.prompt === 'string' && args.prompt.trim() ? args.prompt.trim() : goal;
  return {
    action: 'generative_image_edit',
    args: { ...args, prompt, mode: masked ? 'inpaint' : (args.mode ?? 'direct-edit') },
  };
}

/** Accept only numeric LookLab deltas. A preview must never mount auto-applying controls. */
export function previewProgram(input: unknown, fallback: string): string {
  if (!Array.isArray(input) || input.length !== 3) return fallback;
  const keys = new Set([
    'exposure',
    'warmth',
    'contrast',
    'saturation',
    'vibrance',
    'highlights',
    'shadows',
    'tint',
    'fade',
    'grain',
    'vignette',
    'clarity',
  ]);
  const looks = [];
  for (const look of input) {
    if (!look || typeof look.name !== 'string' || !look.values || typeof look.values !== 'object') return fallback;
    const name = look.name.trim().slice(0, 48);
    const values: Record<string, number> = {};
    for (const [key, v] of Object.entries(look.values)) {
      if (!keys.has(key) || typeof v !== 'number' || !Number.isFinite(v)) continue;
      const value = Math.max(['fade', 'grain', 'vignette'].includes(key) ? 0 : -100, Math.min(100, Math.round(v)));
      if (value) values[key] = value;
    }
    if (!name || !Object.keys(values).length) return fallback;
    looks.push({ name, values });
  }
  if (new Set(looks.map((l) => l.name)).size !== 3) return fallback;
  return (
    'root = Console("Preview looks", "Choose a look to apply it to the photo.", [mix])\nmix = LookLab(' +
    JSON.stringify(looks) +
    ')'
  );
}
