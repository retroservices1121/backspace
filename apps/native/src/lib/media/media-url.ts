import type { Media } from '@backspace/api-client';
import { useQuery } from '@tanstack/react-query';
import { type MediaRef, mediaUrl, supabaseSignedUrl, supabaseSignRequest } from './media-url-core';

// Public storage settings (not secrets; the same values web ships as NEXT_PUBLIC_* vars).
/** R2 public read origin (web NEXT_PUBLIC_R2_PUBLIC_URL). */
export const R2_PUBLIC_URL = process.env.EXPO_PUBLIC_R2_PUBLIC_URL ?? '';
/** Legacy Firebase Storage bucket (web NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET). */
const FIREBASE_STORAGE_BUCKET = process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET ?? '';
/** Legacy Supabase project URL and publishable anon key (web NEXT_PUBLIC_SUPABASE_URL / _ANON_KEY). */
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

const ORIGINS = { r2: R2_PUBLIC_URL, firebaseBucket: FIREBASE_STORAGE_BUCKET };
/** Web signs legacy Supabase URLs for a day; refetch well before they expire. */
const SIGNED_URL_SECONDS = 86_400;

type MediaInput = Pick<Media, 'host' | 'path'> & { type?: string } | null | undefined;

/** Synchronous URL for a Media row (R2, URL, legacy Firebase), or null. */
export function resolveMediaUrl(media: MediaInput): string | null {
  return mediaUrl(media, ORIGINS);
}

/** True if this row may produce a URL (synchronously or via a Supabase signed URL). */
export function canResolveMedia(media: MediaInput): boolean {
  return Boolean(resolveMediaUrl(media) || (SUPABASE_ANON_KEY && supabaseSignRequest(media, SUPABASE_URL)));
}

async function signSupabase(media: MediaRef): Promise<string | null> {
  const request = supabaseSignRequest(media, SUPABASE_URL);
  if (!request || !SUPABASE_ANON_KEY) return null;
  const response = await fetch(request.url, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresIn: SIGNED_URL_SECONDS }),
  });
  if (!response.ok) return null;
  return supabaseSignedUrl(request.storageBase, await response.json());
}

/**
 * URL for a Media row, like web `mediaToURL`: synchronous for R2 / URL / Firebase rows, and a cached
 * signed URL for legacy Supabase rows. Null while signing or when the row cannot be shown.
 */
export function useMediaUri(media: MediaInput): string | null {
  const direct = resolveMediaUrl(media);
  const ref: MediaRef | null = media && !direct && media.host === 'SUPABASE' ? { host: media.host, path: media.path, type: media.type } : null;
  const signed = useQuery({
    queryKey: ['media-signed-url', ref?.type ?? '', ref?.path ?? ''],
    queryFn: () => signSupabase(ref as MediaRef),
    enabled: Boolean(ref && SUPABASE_ANON_KEY),
    staleTime: (SIGNED_URL_SECONDS / 2) * 1000,
    gcTime: (SIGNED_URL_SECONDS / 2) * 1000,
    retry: 1,
  });
  return direct ?? (ref ? signed.data ?? null : null);
}
