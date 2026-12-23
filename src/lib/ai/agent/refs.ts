/**
 * Short names for layers, masks and texts: L2, M1, T1. The same names are drawn on the picture the agent gets, so
 * it can tell which entry in the list is which thing in the photo. Real ids are long and mean nothing to it.
 */
interface Named {
  id: string;
  name: string;
}
export interface DocumentParts {
  layers: Named[];
  masks: Named[];
  texts: Named[];
}

/** Arguments that name a layer, a mask or a text. */
const REF_KEYS = ['layerId', 'maskId', 'otherId', 'id'] as const;
const KIND = { layers: 'L', masks: 'M', texts: 'T' } as const;

export class RefBook {
  private byId = new Map<string, string>();
  private byRef = new Map<string, string>();
  private count = { L: 0, M: 0, T: 0 };
  private parts: DocumentParts = { layers: [], masks: [], texts: [] };

  /** Names whatever is new. A name is never given to something else, so what the agent said before stays true. */
  sync(parts: DocumentParts) {
    this.parts = parts;
    for (const kind of ['layers', 'masks', 'texts'] as const)
      for (const { id } of parts[kind]) {
        if (this.byId.has(id)) continue;
        const letter = KIND[kind];
        const ref = letter + ++this.count[letter];
        this.byId.set(id, ref);
        this.byRef.set(ref, id);
      }
  }

  ref(id: string | null | undefined): string | null {
    return (id && this.byId.get(id)) || null;
  }

  /** Replaces real ids in a tool's report. */
  hideIds(text: string): string {
    for (const [id, ref] of this.byId) if (text.includes(id)) text = text.split(id).join(ref);
    return text;
  }

  private find(value: string, key: string): string | null {
    const live = [...this.parts.layers, ...this.parts.masks, ...this.parts.texts];
    const id = this.byRef.get(value.toUpperCase()) ?? value;
    if (live.some((p) => p.id === id)) return id;
    // Models also use the name they read in the list
    const pool = key === 'layerId' ? this.parts.layers : key === 'id' ? live : this.parts.masks;
    const named = pool.filter((p) => p.name.toLowerCase() === value.toLowerCase());
    return named.length === 1 ? named[0].id : null;
  }

  /** The same arguments with real ids, or what is wrong with them. */
  resolve(args: Record<string, unknown>): { args: Record<string, unknown> } | { error: string } {
    const out = { ...args };
    for (const key of REF_KEYS) {
      const value = out[key];
      if (typeof value !== 'string' || !value.trim()) continue;
      const id = this.find(value.trim(), key);
      if (id) out[key] = id;
      else if (key !== 'id' || this.byRef.has(value.toUpperCase()))
        return { error: `Nothing was done: there is no ${value} now. ${this.list()}` };
    }
    if (Array.isArray(out.ids)) out.ids = out.ids.map((v) => (typeof v === 'string' && this.find(v, 'layerId')) || v);
    return { args: out };
  }

  private list() {
    const names = [...this.parts.layers, ...this.parts.masks, ...this.parts.texts].map(
      (p) => `${this.byId.get(p.id)} "${p.name}"`,
    );
    return names.length ? `There is: ${names.join(', ')}.` : 'There are no layers or masks yet.';
  }
}
