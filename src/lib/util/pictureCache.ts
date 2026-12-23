/**
 * Decoded pictures by URL. The ones in use always stay; of the rest, the most recently used stay up
 * to a memory budget, so undo and going back to a photo are still quick.
 */
export class PictureCache<T> {
  private items = new Map<string, T>();

  /** `budget`: bytes of pictures not in use to hold on to. `bytes`: what one takes in memory. */
  constructor(
    private budget: number,
    private bytes: (item: T) => number,
  ) {}

  has(url: string): boolean {
    return this.items.has(url);
  }

  get(url: string): T | undefined {
    const item = this.items.get(url);
    if (item !== undefined) this.set(url, item);
    return item;
  }

  /** Puts it last: the order of the map is the order of use. */
  set(url: string, item: T) {
    this.items.delete(url);
    this.items.set(url, item);
  }

  /** Lets go of the longest unused pictures. `keepSpare` false: of everything not in use. */
  release(inUse: Iterable<string | null | undefined>, keepSpare = true) {
    const used = new Set(inUse);
    let left = keepSpare ? this.budget : 0;
    for (const [url, item] of [...this.items].reverse()) {
      if (used.has(url)) continue;
      left -= this.bytes(item);
      if (left < 0) this.items.delete(url);
    }
  }
}

export const MB = 1024 * 1024;
/** Four bytes a pixel. */
export const pictureBytes = (p: { width: number; height: number }) => p.width * p.height * 4;
