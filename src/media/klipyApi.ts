import type { PickerMediaItem } from '@components/design-system';
import { env } from '@config/env';

/** Klipy (klipy.com) GIF/sticker API (docs.klipy.com). Response shape (checked
 * against the live API, 2026-12): `{ result, data: { data: [...],
 * current_page, per_page, has_next, meta } }`, each item `{ id, slug, title,
 * type, file: { hd/md/sm/xs: { gif?, webp?, jpg?, png?, mp4?, webm? } },
 * tags, blur_preview }`, every variant `{ url, width, height, size }` with
 * `size` in bytes.
 *
 * What we send is always a `.gif` variant, so `MessageBubble` renders every
 * sticker/GIF the same way: a remote `Image` URI loaded straight from Klipy's
 * CDN (Klipy's integration rules forbid re-hosting or caching the media).
 * React Native's `Image` animates `.gif` on both platforms (Android through
 * Fresco's animated-gif module, on by default via `expo.gif.enabled`), but not
 * animated `.webp` on Android (`expo.webp.animated` is off).
 *
 * The tier is picked by file size, not just "hd": a GIF's `hd.gif` is often
 * 2–4 MB, which `Image` must download in full before it shows anything, so
 * on a phone network the bubble stayed blank and every viewer paid for it.
 * Stickers are small (tens of KB) and keep their `hd` art. */

const BASE_URL = 'https://api.klipy.com/api/v1';
const PER_PAGE = 30;

/** Largest `.gif` we send. Klipy's `md` GIFs run ~1–2 MB, `sm` (220 px wide,
 * the size Tenor-style "tinygif" chat previews use) a few hundred KB. */
export const MAX_SEND_BYTES = 1024 * 1024;

/** Trending/search results are reused for this long. ChatDetailScreen mounts
 * both pickers on every chat open, whether or not the panel is ever opened,
 * so without this every chat open cost two API calls: with a Testing-mode
 * key (100 requests/hour for the whole app) that ran out within minutes and
 * the panel showed only an error. Only the result list (URLs) is kept, in
 * memory, never the media itself. */
const RESULT_TTL_MS = 5 * 60 * 1000;
const MAX_CACHED_QUERIES = 20;

type MediaKind = 'gifs' | 'stickers';

interface KlipyFileVariant {
  url: string;
  width: number;
  height: number;
  size?: number;
}

interface KlipyFileSizeTier {
  gif?: KlipyFileVariant;
  webp?: KlipyFileVariant;
  jpg?: KlipyFileVariant;
  png?: KlipyFileVariant;
  mp4?: KlipyFileVariant;
  webm?: KlipyFileVariant;
}

type Tier = 'hd' | 'md' | 'sm' | 'xs';
const TIERS_LARGEST_FIRST: Tier[] = ['hd', 'md', 'sm', 'xs'];

export interface KlipyItem {
  id: number;
  slug?: string;
  title?: string;
  type?: string;
  file?: Partial<Record<Tier, KlipyFileSizeTier>>;
}

interface KlipyResponse {
  result: boolean;
  data?: {
    data?: KlipyItem[];
    current_page?: number;
    per_page?: number;
    has_next?: boolean;
  };
}

/** User-facing message for every way a Klipy request can fail. `MediaGrid`
 * shows `error` as-is, so it must never be a developer message. */
export class KlipyError extends Error {
  constructor(
    message: string,
    readonly reason: 'unconfigured' | 'rate-limited' | 'offline' | 'failed',
  ) {
    super(message);
    this.name = 'KlipyError';
  }
}

const MESSAGES = {
  unconfigured: 'Stickers and GIFs aren’t available right now',
  'rate-limited': 'Too many searches right now. Try again in a few minutes.',
  offline: 'Can’t load. Check your connection and try again.',
  failed: 'Couldn’t load. Try again in a moment.',
} as const;

function klipyError(reason: KlipyError['reason']): KlipyError {
  return new KlipyError(MESSAGES[reason], reason);
}

/** The variant to send: the largest `.gif` at or under `MAX_SEND_BYTES`.
 * Without size info it falls back to `sm`, the tier that was always small
 * enough. If every `.gif` is too big, the smallest one. */
function pickSendVariant(file: Partial<Record<Tier, KlipyFileSizeTier>>): KlipyFileVariant | undefined {
  const gifs = TIERS_LARGEST_FIRST.map((tier) => file[tier]?.gif).filter(
    (v): v is KlipyFileVariant => !!v?.url,
  );
  if (gifs.length === 0) return file.hd?.webp ?? file.md?.webp ?? file.sm?.webp;
  const fits = gifs.find((v) => v.size != null && v.size <= MAX_SEND_BYTES);
  if (fits) return fits;
  if (gifs.every((v) => v.size == null)) {
    return file.sm?.gif ?? file.md?.gif ?? file.xs?.gif ?? file.hd?.gif;
  }
  return [...gifs].sort((a, b) => (a.size ?? Infinity) - (b.size ?? Infinity))[0];
}

/** Maps one item to a picker cell, or `null` when it has nothing usable (one
 * bad item must not blank the whole grid). */
export function mapItem(item: KlipyItem): PickerMediaItem | null {
  const file = item.file;
  if (!file) return null;
  const preview = file.sm?.webp ?? file.sm?.gif ?? file.xs?.webp ?? file.xs?.gif ?? file.md?.webp;
  const full = pickSendVariant(file);
  const previewUri = preview?.url ?? full?.url;
  const fullUri = full?.url ?? preview?.url;
  if (!previewUri || !fullUri) return null;
  return { id: item.id, previewUri, fullUri };
}

interface CacheEntry {
  at: number;
  promise: Promise<PickerMediaItem[]>;
}
const resultCache = new Map<string, CacheEntry>();

/** Test hook: forget cached results. */
export function clearKlipyCache(): void {
  resultCache.clear();
}

async function request(kind: MediaKind, query: string): Promise<PickerMediaItem[]> {
  const endpoint = query ? 'search' : 'trending';
  const params = new URLSearchParams({ per_page: String(PER_PAGE) });
  if (query) params.set('q', query);

  let response: Response;
  try {
    response = await fetch(`${BASE_URL}/${env.klipyApiKey}/${kind}/${endpoint}?${params.toString()}`);
  } catch (error) {
    if (__DEV__) console.log('[klipy] network error:', error);
    throw klipyError('offline');
  }
  if (response.status === 429) throw klipyError('rate-limited');
  if (response.status === 401 || response.status === 403) {
    if (__DEV__) console.log('[klipy] key rejected:', response.status);
    throw klipyError('unconfigured');
  }
  if (!response.ok) {
    if (__DEV__) console.log('[klipy] request failed:', response.status);
    throw klipyError('failed');
  }
  let json: KlipyResponse;
  try {
    json = (await response.json()) as KlipyResponse;
  } catch {
    throw klipyError('failed');
  }
  if (!json.result || !Array.isArray(json.data?.data)) throw klipyError('failed');
  return json.data.data.map(mapItem).filter((item): item is PickerMediaItem => item !== null);
}

async function fetchMedia(kind: MediaKind, query: string): Promise<PickerMediaItem[]> {
  if (!env.klipyApiKey) {
    if (__DEV__) console.log('[klipy] EXPO_PUBLIC_KLIPY_API_KEY is not set');
    throw klipyError('unconfigured');
  }
  const trimmed = query.trim();
  const key = `${kind}:${trimmed.toLowerCase()}`;
  const now = Date.now();
  const cached = resultCache.get(key);
  if (cached && now - cached.at < RESULT_TTL_MS) return cached.promise;

  const promise = request(kind, trimmed);
  resultCache.delete(key);
  resultCache.set(key, { at: now, promise });
  while (resultCache.size > MAX_CACHED_QUERIES) {
    const oldest = resultCache.keys().next().value;
    if (oldest === undefined) break;
    resultCache.delete(oldest);
  }
  // Only successes are reused: a failure is retried on the next call.
  promise.catch(() => {
    if (resultCache.get(key)?.promise === promise) resultCache.delete(key);
  });
  return promise;
}

/** `query === ''` returns trending GIFs; otherwise searches. Rejects with a
 * `KlipyError` whose message is safe to show. */
export function fetchGifs(query: string): Promise<PickerMediaItem[]> {
  return fetchMedia('gifs', query);
}

/** `query === ''` returns trending stickers; otherwise searches. */
export function fetchStickers(query: string): Promise<PickerMediaItem[]> {
  return fetchMedia('stickers', query);
}
