/**
 * TanStack Query keys for Backspace (social) API data. Keep every social key here so invalidation stays
 * consistent. Keys for flag-gated features live alongside those features.
 */
export const queryKeys = {
  me: ['me'] as const,
};

/** Communities (phase b). `all` prefixes every community key so one invalidation refreshes them all. */
export const communityKeys = {
  all: ['communities'] as const,
  mine: ['communities', 'mine'] as const,
  trending: ['communities', 'trending'] as const,
  /** Public preview (GET /community/{uuid}) of a community the caller has not joined. */
  preview: (uuid: string) => ['communities', 'preview', uuid] as const,
  /** Infinite query of a channel's messages, keyed by the numeric channel id. */
  messages: (channelId: string) => ['communities', 'messages', channelId] as const,
};
