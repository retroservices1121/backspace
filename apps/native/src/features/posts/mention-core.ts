// Pure @mention typeahead rules for the composer. No React Native, Expo or workspace imports, so it
// compiles on its own for `node --test` (see tsconfig.test.json).
//
// Web's composer stores plain text, and web renders `@handle` (braceless, at the start of a word) and
// `@{handle}` (braced) as mentions (SmartContent). Inserting a suggestion writes `@handle ` for normal
// usernames and the braced form only for legacy handles the braceless form cannot carry.

/** Most suggestions shown at once (web RichInput `.slice(0, 10)`). */
export const MAX_MENTION_SUGGESTIONS = 10;

export interface ActiveMention {
  /** Index of the `@`. */
  start: number;
  /** Text typed after the `@` up to the cursor. */
  query: string;
}

/**
 * The mention being typed at `cursor`: an `@` at the start of the text or after whitespace, followed by
 * handle characters up to the cursor. Null when the cursor is not inside such a token.
 */
export function activeMention(text: string, cursor: number): ActiveMention | null {
  if (cursor < 0 || cursor > text.length) return null;
  const before = text.slice(0, cursor);
  const match = /(^|\s)@([A-Za-z0-9_.-]{0,50})$/.exec(before);
  if (!match) return null;
  return { start: before.length - match[2].length - 1, query: match[2] };
}

/** How a username is written into post text so web and native both render it as a mention. */
export function mentionToken(username: string): string {
  return /^[A-Za-z0-9_]{2,}$/.test(username) ? `@${username}` : `@{${username}}`;
}

/**
 * Replaces the active mention with the picked username; returns the new text and cursor. Only the rest of
 * the handle's word characters after the cursor are replaced; everything else, including `.`, `-`, other
 * punctuation and line breaks, is kept. A space follows the mention unless punctuation already does (web
 * renders `@handle,` as a mention followed by `,`); one existing space is reused instead of doubling it.
 */
export function insertMention(text: string, mention: ActiveMention, cursor: number, username: string): { text: string; cursor: number } {
  const token = mentionToken(username);
  const rest = text.slice(cursor).replace(/^[A-Za-z0-9_]*/, '');
  const joined = rest === '' || /^\s/.test(rest) ? ` ${rest.replace(/^ /, '')}` : rest;
  const next = `${text.slice(0, mention.start)}${token}${joined}`;
  const gap = joined.startsWith(' ') ? 1 : 0;
  return { text: next, cursor: mention.start + token.length + gap };
}

/**
 * Suggestions for `query` from `users`, like web RichInput: usernames starting with the query
 * (case-insensitive), de-duplicated, without the author, at most `MAX_MENTION_SUGGESTIONS`. An empty
 * query (a bare `@`) keeps every user, so the caller passes the people the viewer follows (web seeds its
 * suggestions from `user.following`).
 */
export function mentionSuggestions<U extends { id: string; username: string }>(users: readonly U[] | undefined, query: string, selfId?: string | null): U[] {
  const needle = query.toLowerCase();
  const seen = new Set<string>();
  const out: U[] = [];
  for (const user of users ?? []) {
    if (!user.username || seen.has(user.id) || (selfId && user.id === selfId)) continue;
    if (!user.username.toLowerCase().startsWith(needle)) continue;
    seen.add(user.id);
    out.push(user);
    if (out.length >= MAX_MENTION_SUGGESTIONS) break;
  }
  return out;
}
