/**
 * The .vibegraph file format: a project with every picture stored once.
 *
 * Undo steps share most of their pictures. Long texts (pictures, masks, liquify fields) are moved to
 * a list, and the project points at them with `{ $pic: number }`.
 *
 * A file is ordinary JSON with one picture per line, so it can be written and read a line at a time:
 * no single text has to hold the whole file (browsers stop at about 512 MB).
 */
export interface PackedProject {
  /** The project as JSON, with pictures replaced by their place in the list. */
  head: string;
  pictures: string[];
}

/** Shorter texts are not worth pointing at. */
const LONG = 1024;
const LIST_START = ',"pictures":[';
const DAMAGED = 'The project file is damaged or incomplete';

export function packProject(project: object): PackedProject {
  const places = new Map<string, number>();
  const head = JSON.stringify(project, (_key, value) => {
    if (typeof value !== 'string' || value.length < LONG) return value;
    let place = places.get(value);
    if (place === undefined) places.set(value, (place = places.size));
    return { $pic: place };
  });
  return { head, pictures: [...places.keys()] };
}

export function unpackProject<T = unknown>({ head, pictures }: PackedProject): T {
  return JSON.parse(head, (_key, value) => {
    if (typeof value?.$pic !== 'number') return value;
    const picture = pictures[value.$pic];
    if (typeof picture !== 'string') throw new Error(DAMAGED);
    return picture;
  });
}

export function projectBlob(project: object): Blob {
  const { head, pictures } = packProject(project);
  const lines = pictures.map((p, i) => JSON.stringify(p) + (i < pictures.length - 1 ? ',\n' : '\n'));
  return new Blob([head.slice(0, -1), LIST_START, '\n', ...lines, ']}'], { type: 'application/json' });
}

async function* linesOf(file: Blob): AsyncGenerator<string> {
  const reader = file.stream().getReader();
  let parts: Uint8Array<ArrayBuffer>[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      let from = 0;
      for (let end = value.indexOf(10); end >= 0; end = value.indexOf(10, from)) {
        parts.push(value.subarray(from, end));
        yield await new Blob(parts).text();
        parts = [];
        from = end + 1;
      }
      parts.push(value.subarray(from));
    }
    yield await new Blob(parts).text();
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/** Reads a project file, including the older ones that repeat every picture. */
export async function readProject<T = unknown>(file: Blob): Promise<T> {
  const lines = linesOf(file);
  const first = (await lines.next()).value as string;
  if (!first.trimEnd().endsWith(LIST_START)) {
    await lines.return(undefined);
    return JSON.parse(await file.text());
  }
  const pictures: string[] = [];
  let complete = false;
  for await (const line of lines) {
    const text = line.trim();
    if (text === ']}') complete = true;
    else if (text) pictures.push(JSON.parse(text.replace(/,$/, '')));
  }
  if (!complete) throw new Error(DAMAGED);
  return unpackProject<T>({ head: first.trimEnd().slice(0, -LIST_START.length) + '}', pictures });
}
