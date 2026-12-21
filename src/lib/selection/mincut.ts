/**
 * Min-cut / max-flow for image segmentation graphs.
 *
 * Search-tree augmenting-path method described in Y. Boykov & V. Kolmogorov, "An Experimental
 * Comparison of Min-Cut/Max-Flow Algorithms for Energy Minimization in Vision" (IEEE PAMI 2004):
 * a source tree and a sink tree grow towards each other, each meeting gives an augmenting path,
 * and nodes cut off by saturation are re-attached (or freed) instead of rebuilding the trees.
 *
 * Written for Vibegraph. Arcs are stored in pairs (arc a and its reverse a ^ 1), so a node's parent
 * link is just "the arc from me to my parent" and its reverse is found with one XOR.
 * Dependency-free so it can run inside Web Workers.
 */

const FREE = 0;
const SRC = 1;
const SNK = 2;

/** parent[] markers (real parents are arc indices >= 0). */
const NO_PARENT = -1;
const FROM_TERMINAL = -2;
const ORPHANED = -3;

export class MinCut {
  readonly n: number;
  /** Net terminal capacity: > 0 = residual from the source, < 0 = residual to the sink. */
  private excess: Float64Array;
  private firstArc: Int32Array;
  private tree: Uint8Array;
  private parent: Int32Array;
  /** Distance-to-terminal cache for re-attachment, valid when stamp[i] === clock. */
  private stamp: Int32Array;
  private depth: Int32Array;
  private queued: Uint8Array;

  private to: Int32Array;
  private nextArc: Int32Array;
  private cap: Float64Array;
  private arcs = 0;

  private flow = 0;
  private clock = 1;

  constructor(nodeCount: number, edgeHint = nodeCount * 4) {
    this.n = nodeCount;
    this.excess = new Float64Array(nodeCount);
    this.firstArc = new Int32Array(nodeCount).fill(-1);
    this.tree = new Uint8Array(nodeCount);
    this.parent = new Int32Array(nodeCount).fill(NO_PARENT);
    this.stamp = new Int32Array(nodeCount);
    this.depth = new Int32Array(nodeCount);
    this.queued = new Uint8Array(nodeCount);
    const arcCap = Math.max(8, edgeHint * 2);
    this.to = new Int32Array(arcCap);
    this.nextArc = new Int32Array(arcCap);
    this.cap = new Float64Array(arcCap);
  }

  /** Adds terminal capacities: `fromSource` is paid if i ends on the sink side, `toSink` if on the source side. */
  addTerminal(i: number, fromSource: number, toSink: number): void {
    // Only the difference matters for the cut; the common part is flow that always passes.
    const e = this.excess[i];
    let s = fromSource;
    let t = toSink;
    if (e > 0) s += e;
    else t -= e;
    this.flow += Math.min(s, t);
    this.excess[i] = s - t;
  }

  /** Adds an undirected-capable edge: `capIJ` from i to j, `capJI` from j to i. */
  addEdge(i: number, j: number, capIJ: number, capJI: number): void {
    if (this.arcs + 2 > this.to.length) this.growArcs();
    const a = this.arcs;
    this.to[a] = j;
    this.cap[a] = capIJ;
    this.nextArc[a] = this.firstArc[i];
    this.firstArc[i] = a;
    this.to[a + 1] = i;
    this.cap[a + 1] = capJI;
    this.nextArc[a + 1] = this.firstArc[j];
    this.firstArc[j] = a + 1;
    this.arcs += 2;
  }

  private growArcs(): void {
    const size = this.to.length * 2;
    const to = new Int32Array(size);
    to.set(this.to);
    const nx = new Int32Array(size);
    nx.set(this.nextArc);
    const cp = new Float64Array(size);
    cp.set(this.cap);
    this.to = to;
    this.nextArc = nx;
    this.cap = cp;
  }

  /** True when node i ended on the source side of the minimum cut. */
  isSource(i: number): boolean {
    return this.tree[i] === SRC;
  }

  /** Runs the solver and returns the max-flow value (= min-cut cost). */
  solve(): number {
    const n = this.n;
    const { excess, tree, parent, firstArc, to, nextArc, cap, queued } = this;
    // Active-node FIFO; a node is in it at most once (guarded by `queued`), so n slots suffice.
    const ring = new Int32Array(n + 1);
    let head = 0;
    let tail = 0;
    const push = (v: number) => {
      if (queued[v]) return;
      queued[v] = 1;
      ring[tail] = v;
      tail = tail === n ? 0 : tail + 1;
    };
    const orphans: number[] = [];

    for (let i = 0; i < n; i++) {
      if (excess[i] > 0) tree[i] = SRC;
      else if (excess[i] < 0) tree[i] = SNK;
      else continue;
      parent[i] = FROM_TERMINAL;
      this.stamp[i] = 0;
      this.depth[i] = 1;
      push(i);
    }

    while (head !== tail) {
      const p = ring[head];
      const side = tree[p];
      if (side === FREE) {
        queued[p] = 0;
        head = head === n ? 0 : head + 1;
        continue;
      }

      // --- growth: look for a neighbour to claim or a meeting with the other tree
      let meet = -1; // arc from the source-side node to the sink-side node
      for (let a = firstArc[p]; a !== -1; a = nextArc[a]) {
        const q = to[a];
        if (side === SRC) {
          if (cap[a] <= 0) continue;
          if (tree[q] === FREE) {
            tree[q] = SRC;
            parent[q] = a ^ 1;
            this.stamp[q] = this.stamp[p];
            this.depth[q] = this.depth[p] + 1;
            push(q);
          } else if (tree[q] === SNK) {
            meet = a;
            break;
          }
        } else {
          if (cap[a ^ 1] <= 0) continue;
          if (tree[q] === FREE) {
            tree[q] = SNK;
            parent[q] = a ^ 1;
            this.stamp[q] = this.stamp[p];
            this.depth[q] = this.depth[p] + 1;
            push(q);
          } else if (tree[q] === SRC) {
            meet = a ^ 1;
            break;
          }
        }
      }

      if (meet === -1) {
        queued[p] = 0;
        head = head === n ? 0 : head + 1;
        continue;
      }

      // --- augmentation along source-root .. u -> v .. sink-root
      this.clock++;
      const u = to[meet ^ 1];
      const v = to[meet];
      let f = cap[meet];
      for (let i = u; ;) {
        const pa = parent[i];
        if (pa === FROM_TERMINAL) {
          if (excess[i] < f) f = excess[i];
          break;
        }
        if (cap[pa ^ 1] < f) f = cap[pa ^ 1];
        i = to[pa];
      }
      for (let i = v; ;) {
        const pa = parent[i];
        if (pa === FROM_TERMINAL) {
          if (-excess[i] < f) f = -excess[i];
          break;
        }
        if (cap[pa] < f) f = cap[pa];
        i = to[pa];
      }

      cap[meet] -= f;
      cap[meet ^ 1] += f;
      for (let i = u; ;) {
        const pa = parent[i];
        if (pa === FROM_TERMINAL) {
          excess[i] -= f;
          if (excess[i] <= 0) {
            parent[i] = ORPHANED;
            orphans.push(i);
          }
          break;
        }
        cap[pa] += f;
        cap[pa ^ 1] -= f;
        const up = to[pa];
        if (cap[pa ^ 1] <= 0) {
          parent[i] = ORPHANED;
          orphans.push(i);
        }
        i = up;
      }
      for (let i = v; ;) {
        const pa = parent[i];
        if (pa === FROM_TERMINAL) {
          excess[i] += f;
          if (excess[i] >= 0) {
            parent[i] = ORPHANED;
            orphans.push(i);
          }
          break;
        }
        cap[pa] -= f;
        cap[pa ^ 1] += f;
        const up = to[pa];
        if (cap[pa] <= 0) {
          parent[i] = ORPHANED;
          orphans.push(i);
        }
        i = up;
      }
      this.flow += f;

      // --- adoption: re-attach each orphan to a valid parent in its own tree, or free it
      while (orphans.length > 0) {
        const o = orphans.pop() as number;
        this.adopt(o, orphans, push);
      }
      // p stays at the head of the queue: it may have more paths to offer.
    }
    return this.flow;
  }

  /** Walks from q towards its root; returns the root distance, or -1 if the chain is broken. */
  private rootDistance(q: number): number {
    const { parent, to, stamp, depth } = this;
    let d = 0;
    let j = q;
    for (;;) {
      if (stamp[j] === this.clock) {
        d += depth[j];
        break;
      }
      const pa = parent[j];
      d++;
      if (pa === FROM_TERMINAL) {
        stamp[j] = this.clock;
        depth[j] = 1;
        break;
      }
      if (pa < 0) return -1; // orphaned or free
      j = to[pa];
    }
    // Cache distances along the verified chain for later look-ups in this round.
    let k = d;
    for (j = q; stamp[j] !== this.clock; j = to[parent[j]]) {
      stamp[j] = this.clock;
      depth[j] = k--;
    }
    return d;
  }

  private adopt(o: number, orphans: number[], push: (v: number) => void): void {
    const { tree, parent, firstArc, to, nextArc, cap } = this;
    const side = tree[o];
    let bestArc = -1;
    let bestD = 0x7fffffff;
    for (let a = firstArc[o]; a !== -1; a = nextArc[a]) {
      const q = to[a];
      if (tree[q] !== side) continue;
      // residual must run parent -> child in the source tree, child -> parent in the sink tree
      if ((side === SRC ? cap[a ^ 1] : cap[a]) <= 0) continue;
      const d = this.rootDistance(q);
      if (d >= 0 && d < bestD) {
        bestD = d;
        bestArc = a;
      }
    }
    if (bestArc !== -1) {
      parent[o] = bestArc;
      this.stamp[o] = this.clock;
      this.depth[o] = bestD + 1;
      return;
    }
    // No valid parent: free o; neighbours that could feed it become active, its children orphans.
    tree[o] = FREE;
    parent[o] = NO_PARENT;
    for (let a = firstArc[o]; a !== -1; a = nextArc[a]) {
      const q = to[a];
      if (tree[q] !== side) continue;
      if ((side === SRC ? cap[a ^ 1] : cap[a]) > 0) push(q);
      const qa = parent[q];
      if (qa >= 0 && to[qa] === o) {
        parent[q] = ORPHANED;
        orphans.push(q);
      }
    }
  }
}
