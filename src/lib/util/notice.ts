/** Reads the little Markdown PRIVACY.md uses (headings, lists, bold, links), so the app can show the same text. */
export interface NoticePart {
  text: string;
  bold?: boolean;
  url?: string;
}
export interface NoticeBlock {
  kind: 'heading' | 'item' | 'text';
  parts: NoticePart[];
}

export function parseNotice(markdown: string): NoticeBlock[] {
  return markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('# '))
    .map((line) => {
      const kind = line.startsWith('## ') ? 'heading' : line.startsWith('- ') ? 'item' : 'text';
      const body = line.replace(/^(## |- )/, '');
      const parts: NoticePart[] = [];
      let at = 0;
      for (const m of body.matchAll(/\*\*(.+?)\*\*|\[([^\]]+)\]\((https:[^)]+)\)|`([^`]+)`/g)) {
        if (m.index > at) parts.push({ text: body.slice(at, m.index) });
        parts.push(m[1] ? { text: m[1], bold: true } : m[2] ? { text: m[2], url: m[3] } : { text: m[4] });
        at = m.index + m[0].length;
      }
      if (at < body.length) parts.push({ text: body.slice(at) });
      return { kind, parts };
    });
}
