// Pure rich-text parsing for posts and comments. No React Native, Expo or workspace imports, so it
// compiles on its own for `node --test` (see tsconfig.test.json).
//
// Post and comment text is either a stringified Slate node tree (web's RichInput) or a plain string
// (web's Composer and every legacy row). Web renders the plain form through SmartContent, which links
// URLs (react-linkify) and @mentions (braced `@{handle}` anywhere, braceless `@handle` at the start of a
// word). Hashtags are styled here but, as on web, not tappable.

export type RichSegment =
  | { kind: 'text'; text: string; bold?: boolean; italic?: boolean; code?: boolean }
  | { kind: 'mention'; username: string }
  | { kind: 'link'; url: string; label: string }
  | { kind: 'hashtag'; tag: string };

/** One paragraph (or list item / quote line). */
export interface RichBlock {
  segments: RichSegment[];
  /** 'quote' and 'item' blocks get their own styling; everything else is a paragraph. */
  variant?: 'quote' | 'item' | 'code';
}

type Marks = { bold?: boolean; italic?: boolean; code?: boolean };

// 1: braced mention handle · 2: whitespace before a braceless mention · 3: its handle
// 4: URL · 5: whitespace before a hashtag · 6: its tag
const TOKEN = /@\{([A-Za-z0-9_-]+)\}|(^|\s)@([A-Za-z0-9_]{2,})|(https?:\/\/[^\s]+|www\.[^\s]+)|(^|\s)#([A-Za-z0-9_]+)/g;
const TRAILING_PUNCTUATION = /[.,!?;:'")\]]+$/;

function pushText(out: RichSegment[], text: string, marks: Marks) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.kind === 'text' && !last.bold === !marks.bold && !last.italic === !marks.italic && !last.code === !marks.code) {
    last.text += text;
    return;
  }
  out.push({ kind: 'text', text, ...(marks.bold ? { bold: true } : {}), ...(marks.italic ? { italic: true } : {}), ...(marks.code ? { code: true } : {}) });
}

/** Splits plain text into text, mention, link and hashtag segments. */
export function tokenizeText(text: string, marks: Marks = {}): RichSegment[] {
  const out: RichSegment[] = [];
  if (marks.code) { pushText(out, text, marks); return out; }
  let cursor = 0;
  TOKEN.lastIndex = 0;
  for (let match = TOKEN.exec(text); match; match = TOKEN.exec(text)) {
    const [whole, braced, mentionLead, handle, url, tagLead, tag] = match;
    pushText(out, text.slice(cursor, match.index), marks);
    cursor = match.index + whole.length;
    if (braced) out.push({ kind: 'mention', username: braced });
    else if (handle) { pushText(out, mentionLead ?? '', marks); out.push({ kind: 'mention', username: handle }); }
    else if (url) {
      const trailing = url.match(TRAILING_PUNCTUATION)?.[0] ?? '';
      const label = trailing ? url.slice(0, -trailing.length) : url;
      if (label.length > 4) out.push({ kind: 'link', url: normalizeUrl(label), label });
      else pushText(out, label, marks);
      pushText(out, trailing, marks);
    } else if (tag) { pushText(out, tagLead ?? '', marks); out.push({ kind: 'hashtag', tag }); }
  }
  pushText(out, text.slice(cursor), marks);
  return out;
}

/** Adds https:// to bare `www.` links. Only http(s) links are ever produced. */
export function normalizeUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

/** True for a URL native may open in the browser (http or https only). */
export function isSafeLink(url: string): boolean {
  return /^https?:\/\/[^\s]+$/i.test(url);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function inlineSegments(nodes: unknown, out: RichSegment[]) {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!isRecord(node)) continue;
    if (typeof node.text === 'string') {
      for (const segment of tokenizeText(node.text, { bold: node.bold === true || undefined, italic: node.italic === true || undefined, code: node.code === true || undefined })) {
        if (segment.kind === 'text') pushText(out, segment.text, { bold: segment.bold, italic: segment.italic, code: segment.code });
        else out.push(segment);
      }
      continue;
    }
    if (node.type === 'mention' && typeof node.user === 'string' && node.user) { out.push({ kind: 'mention', username: node.user }); continue; }
    if (node.type === 'link' && typeof node.url === 'string' && node.url) {
      const url = normalizeUrl(node.url.replace(/^\/\//, ''));
      if (isSafeLink(url)) { out.push({ kind: 'link', url, label: node.url }); continue; }
    }
    inlineSegments(node.children, out);
  }
}

function blocksFromNodes(nodes: unknown[], out: RichBlock[], variant?: RichBlock['variant']) {
  for (const node of nodes) {
    if (!isRecord(node)) continue;
    if (node.type === 'bulleted-list' && Array.isArray(node.children)) { blocksFromNodes(node.children, out, 'item'); continue; }
    const segments: RichSegment[] = [];
    if (typeof node.text === 'string') inlineSegments([node], segments);
    else inlineSegments(node.children, segments);
    const own = node.type === 'block-quote' ? 'quote' : node.type === 'code' ? 'code' : node.type === 'list-item' ? 'item' : variant;
    out.push(own ? { segments, variant: own } : { segments });
  }
}

function hasContent(block: RichBlock): boolean {
  return block.segments.some((segment) => segment.kind !== 'text' || segment.text.trim().length > 0);
}

/** Trims empty paragraphs from both ends (Slate documents often end with one). */
function trimBlocks(blocks: RichBlock[]): RichBlock[] {
  let start = 0;
  let end = blocks.length;
  while (start < end && !hasContent(blocks[start])) start += 1;
  while (end > start && !hasContent(blocks[end - 1])) end -= 1;
  return blocks.slice(start, end);
}

function isSlateNode(node: unknown): boolean {
  return isRecord(node) && (typeof node.text === 'string'
    || (Array.isArray(node.children) && node.children.length > 0 && node.children.every(isSlateNode)));
}

function slateNodes(value: string): unknown[] | null {
  if (!value.trimStart().startsWith('[')) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.length && parsed.every(isSlateNode) ? parsed : null;
  } catch {
    return null;
  }
}

export function postTextDraft(original: string) {
  return slateNodes(original) ? richTextToPlain(original) : original;
}

/** Keep the original serialized document for settings-only edits. */
export function postTextEdit(original: string, draft: string) {
  const nodes = slateNodes(original);
  const unchanged = draft === (nodes ? richTextToPlain(original) : original);
  return { text: unchanged ? original : draft.trim(), losesFormatting: Boolean(nodes && !unchanged) };
}

export function parseRichText(value: string | null | undefined): RichBlock[] {
  if (!value) return [];
  const nodes = slateNodes(value);
  if (nodes) {
    const blocks: RichBlock[] = [];
    blocksFromNodes(nodes, blocks);
    return trimBlocks(blocks);
  }
  return trimBlocks(value.split(/\r?\n/).map((line) => ({ segments: tokenizeText(line) })));
}

/** Plain text of stored post/comment text (mentions as "@handle"), for previews and editing. */
export function richTextToPlain(value: string | null | undefined): string {
  return parseRichText(value)
    .map((block) => block.segments.map((segment) => {
      switch (segment.kind) {
        case 'text': return segment.text;
        case 'mention': return `@${segment.username}`;
        case 'link': return segment.label;
        case 'hashtag': return `#${segment.tag}`;
        default: return '';
      }
    }).join(''))
    .join('\n');
}
