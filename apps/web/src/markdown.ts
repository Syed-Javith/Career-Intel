/**
 * The small subset of markdown the assistant writes: headings, paragraphs,
 * bullet and numbered lists with one level of nesting. Inline marks (**bold**,
 * *italic*, [S1] citations) are left in the text for the renderer.
 *
 * Pure and line-based, because models are loose with blank lines: a heading or
 * list often has none around it, and numbered items are often separated by one
 * (which must not restart the numbering).
 */
export interface ListItem {
  text: string;
  children: string[];
}

export type Block =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; start: number; items: ListItem[] };

const HEADING = /^#{1,6}\s+(\S.*)$/;
const ITEM = /^(\s*)(?:([-*•])|(\d+)[.)])\s+(.*)$/;

interface OpenList {
  ordered: boolean;
  start: number;
  indent: number;
  items: ListItem[];
}

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  // An object, not a `let`: flush() replaces the list from a closure, which
  // TypeScript's narrowing of a local variable would not see.
  const open: { list: OpenList | null } = { list: null };
  let blankSinceItem = false;

  const flush = () => {
    if (paragraph.length > 0) blocks.push({ type: 'paragraph', text: paragraph.join('\n') });
    if (open.list) blocks.push({ type: 'list', ordered: open.list.ordered, start: open.list.start, items: open.list.items });
    paragraph = [];
    open.list = null;
    blankSinceItem = false;
  };

  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    if (line.trim() === '') {
      // A blank line ends a paragraph, but a list may continue after it.
      if (open.list) blankSinceItem = true;
      else flush();
      continue;
    }

    const heading = HEADING.exec(line.trim());
    if (heading?.[1]) {
      flush();
      blocks.push({ type: 'heading', text: heading[1].trim() });
      continue;
    }

    const match = ITEM.exec(line);
    if (match) {
      const indent = (match[1] ?? '').replace(/\t/g, '    ').length;
      const ordered = match[3] !== undefined;
      const content = (match[4] ?? '').trim();
      const current = open.list;
      const parent = current?.items.at(-1);

      if (current && parent && indent > current.indent) {
        parent.children.push(content); // nested item: any marker, one level deep
      } else if (current && current.ordered === ordered && indent <= current.indent) {
        current.items.push({ text: content, children: [] });
      } else {
        flush();
        open.list = { ordered, start: ordered ? Number(match[3]) : 1, indent, items: [{ text: content, children: [] }] };
      }
      blankSinceItem = false;
      continue;
    }

    // Plain text: an indented line right under an item continues that item.
    const openList = open.list;
    const last = openList?.items.at(-1);
    if (openList && last && !blankSinceItem && /^\s+/.test(line)) {
      last.text += ` ${line.trim()}`;
      continue;
    }
    if (open.list) flush();
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}
