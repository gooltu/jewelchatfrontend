/**
 * Random message content for the E2E suite: one generator used by the bot
 * server (bots send it) and, through the bot server's `content` route, by
 * Maestro flows (the device types it).
 *
 * Every message starts with a MARKER, `<label> <runId>-<index>` (or
 * `<label> <runId>` for a one-off), followed by a space or a newline, never a
 * digit. Assertions match the marker, never the whole text:
 *
 *   pattern   `(?s)<marker>(\D.*)?`     the whole text, starting at the marker
 *   anywhere  `(?s).*<marker>(\D.*)?`   the marker anywhere (chat-list preview)
 *
 * The marker comes first because a long message is collapsed behind "Show
 * more" (design system MessageBubble: more than 750 characters or 12 lines),
 * and only its start is on screen. `(\D.*)?` stops "Pick 1-1" matching
 * "Pick 1-10". The marker holds letters, digits, spaces and `-` only, and is
 * regex-escaped anyway.
 *
 * Determinism: a message depends only on (seed, label, index, options), never
 * on the run id or on what else ran before it, so `E2E_CONTENT_SEED=<seed>`
 * replays the exact content of a failed case even when it's run alone. Media
 * (sticker/GIF) picks an index into the URL list the bot server loaded; that
 * list can change between runs (it comes from Klipy's trending feed).
 *
 * Kinds and size buckets (the `bucket` field):
 *   word       marker + one word
 *   line       marker + a short sentence (one line on a phone)
 *   lines      marker + 2-4 sentences, 120-300 characters, wraps to a few lines
 *   multiline  marker + 2-8 lines separated by newlines (bots only)
 *   long       marker + paragraphs, 900-1600 characters: collapses behind
 *              "Show more". Typed by the device: one 780-900 character paragraph.
 *   emoji      marker + 1-6 emoji only (bots only)
 *   sticker    a sticker message (body "Sticker", like the app sends; bots only)
 *   gif        a GIF message (body "GIF"; bots only)
 * Text in line/lines/multiline/long gets 1-3 emoji mixed in 30% of the time
 * (bots only; `emoji: true` in the result).
 *
 * Device-typed text (`typed: true`) is plain ASCII on one line: Maestro's
 * `inputText` can't type emoji on Android (adb input), and a newline isn't a
 * reliable way to get a line break into the composer on either platform. It
 * also avoids what iOS's keyboard rewrites: apostrophes, quotes, double spaces
 * and lowercase sentence starts.
 */

export const TEXT_BUCKETS = ['word', 'line', 'lines', 'multiline', 'long', 'emoji'];
export const MEDIA_KINDS = ['sticker', 'gif'];

export const WEIGHTS = { word: 14, line: 26, lines: 18, multiline: 14, long: 10, emoji: 10, sticker: 4, gif: 4 };
/** Device-typed text: only buckets it can type, and long ones rarely (slow to type). */
export const TYPED_WEIGHTS = { word: 25, line: 35, lines: 32, long: 8 };
const TYPED_BUCKETS = Object.keys(TYPED_WEIGHTS);

/** Named size sets for `sizes`. `fit`: bubbles short enough that three of them
 * fit on one screen at once, for cases that select, compare or tap several. */
export const PROFILES = {
  all: TEXT_BUCKETS,
  fit: ['word', 'line', 'lines', 'emoji'],
  compact: ['word', 'line', 'emoji'],
};

/** Same thresholds as the design system's TextContent (600 × 1.25, 12 lines). */
export const COLLAPSE_CHARS = 750;
export const COLLAPSE_LINES = 12;

const EMOJI_MIX_RATE = 0.3;
export const MEDIA_PLACEHOLDER = { sticker: 'Sticker', gif: 'GIF' };

// Plain, correctly spelled, lowercase words: nothing a keyboard autocorrects.
const WORDS = (
  'about above across after again almost along also always another answer apple around back basket ' +
  'before behind below between bird blue boat book bread bright brown busy call came careful carry ' +
  'castle center change city clean clear close cloud coffee cold color corner could country dinner ' +
  'during early earth easy evening every family far farm fast field final finger first floor flower ' +
  'follow forest found friend garden gentle give glass going golden good green group happy heavy help ' +
  'here hill horse house idea island just kitchen known lamp large later laugh leave letter light ' +
  'little long lunch market maybe message middle minute moment morning mountain music near never ' +
  'night north number ocean often open orange other paper party people picture place plain planet ' +
  'quiet quick rain ready river road rock round second short silver simple small smile soft some ' +
  'south spring square stone story street summer sunny table thank there thing today together train ' +
  'travel tree under until valley very village warm water weather window winter with world yellow young'
).split(' ');

// Includes skin tones, ZWJ sequences, flags and variation selectors on purpose.
const EMOJI = [
  '😀', '😂', '🥲', '😍', '🤔', '👍', '👍🏽', '🙏', '🎉', '🔥', '❤️', '💯', '🚀', '🌈', '🍕', '☕',
  '🐱', '🐶', '🌍', '⚽', '🎶', '✨', '🤝', '👨‍👩‍👧‍👦', '🏳️‍🌈', '🇮🇳', '🇯🇵', '👩🏾‍💻', '🫠', '🥹',
];

// ---------------------------------------------------------------------------
// Seeded randomness
// ---------------------------------------------------------------------------

/** 32-bit string hash (xmur3 finaliser). */
export function hash32(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i += 1) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

/** mulberry32: small, fast, good enough for test data. Returns floats in [0, 1). */
export function mulberry32(a) {
  let s = a >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A fresh random seed (a positive 32-bit integer). */
export function newSeed() {
  return (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1;
}

/** `E2E_CONTENT_SEED` -> seed: a number as is, any other string hashed. Empty -> null. */
export function parseSeed(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const s = String(v).trim();
  return /^\d+$/.test(s) ? Number(s) >>> 0 : hash32(s);
}

export function rngFor(seed, key) {
  return mulberry32(hash32(`${seed >>> 0}|${key}`));
}

const int = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

function weighted(rng, choices, weights) {
  const total = choices.reduce((s, c) => s + (weights[c] ?? 0), 0);
  let r = rng() * total;
  for (const c of choices) {
    r -= weights[c] ?? 0;
    if (r < 0) return c;
  }
  return choices[choices.length - 1];
}

// ---------------------------------------------------------------------------
// Markers
// ---------------------------------------------------------------------------

export function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `<label> <runId>-<index>`, or `<label> <runId>` without an index. */
export function makeMarker(label, runId, index) {
  const base = `${String(label).trim()} ${String(runId ?? '').trim()}`.trim();
  if (!/^[A-Za-z0-9 -]+$/.test(base)) {
    throw new Error(`marker "${base}" must be letters, digits, spaces and "-" only`);
  }
  return index === undefined || index === null || index === '' ? base : `${base}-${index}`;
}

/** Regex (Maestro, Java syntax) for a whole text that starts with `marker`. */
export function markerPattern(marker) {
  return `(?s)${escapeRegex(marker)}(\\D.*)?`;
}

/** Regex for a text that holds `marker` anywhere (a chat-list preview). */
export function markerAnywhere(marker) {
  return `(?s).*${escapeRegex(marker)}(\\D.*)?`;
}

/** Does `body` hold `marker` (not followed by another digit)? Case-insensitive,
 * as a phone keyboard may auto-capitalise what Maestro types. */
export function hasMarker(body, marker) {
  return new RegExp(`${escapeRegex(marker)}(\\D|$)`, 'i').test(String(body ?? ''));
}

/** Index of a `<label> <runId>-<index>` marker in `body`, or null. */
export function markerIndex(body, label, runId) {
  const m = new RegExp(`${escapeRegex(makeMarker(label, runId))}-(\\d+)(\\D|$)`, 'i').exec(String(body ?? ''));
  return m ? Number(m[1]) : null;
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

function sentence(rng, minWords, maxWords) {
  const n = int(rng, minWords, maxWords);
  const words = [];
  for (let i = 0; i < n; i += 1) words.push(pick(rng, WORDS));
  if (n > 5 && rng() < 0.4) words[int(rng, 2, n - 3)] += ',';
  words[0] = words[0][0].toUpperCase() + words[0].slice(1);
  return `${words.join(' ')}.`;
}

function sentencesUpTo(rng, minChars, maxChars, sep) {
  const target = int(rng, minChars, maxChars);
  let out = sentence(rng, 5, 12);
  while (out.length < target) {
    const next = sentence(rng, 5, 12);
    if (out.length + sep.length + next.length > maxChars) break;
    out += sep + next;
  }
  return out;
}

function emojiRun(rng, min, max) {
  const n = int(rng, min, max);
  const sep = rng() < 0.5 ? '' : ' ';
  const out = [];
  for (let i = 0; i < n; i += 1) out.push(pick(rng, EMOJI));
  return out.join(sep);
}

/** Puts 1-3 emoji between words (never right after the marker). */
function mixEmoji(rng, body) {
  const tokens = body.split(' ');
  const n = int(rng, 1, 3);
  for (let i = 0; i < n; i += 1) {
    const at = int(rng, 1, tokens.length);
    tokens.splice(at, 0, pick(rng, EMOJI));
  }
  return tokens.join(' ');
}

function bodyFor(rng, bucket, typed) {
  switch (bucket) {
    case 'word':
      return pick(rng, WORDS);
    case 'line':
      return sentence(rng, 3, 8);
    case 'lines':
      return sentencesUpTo(rng, 120, 300, ' ');
    case 'multiline': {
      const n = int(rng, 2, 8);
      const lines = [];
      for (let i = 0; i < n; i += 1) lines.push(rng() < 0.15 && i > 0 && i < n - 1 ? '' : sentence(rng, 2, 7));
      return lines.join('\n');
    }
    case 'long': {
      if (typed) return sentencesUpTo(rng, 780, 900, ' ');
      const target = int(rng, 900, 1600);
      const paras = [];
      let len = 0;
      while (len < target) {
        const p = sentencesUpTo(rng, 150, 420, ' ');
        paras.push(p);
        len += p.length + 2;
      }
      return paras.join('\n\n');
    }
    case 'emoji':
      return emojiRun(rng, 1, 6);
    default:
      throw new Error(`unknown bucket ${bucket}`);
  }
}

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

/** `sizes`: array, comma list, or a PROFILES name; default every text bucket. */
export function resolveSizes(sizes) {
  if (sizes === undefined || sizes === null || sizes === '') return [...TEXT_BUCKETS];
  const list = Array.isArray(sizes) ? sizes.map(String) : String(sizes).split(',').map((s) => s.trim()).filter(Boolean);
  const out = new Set();
  for (const s of list) {
    if (PROFILES[s]) PROFILES[s].forEach((b) => out.add(b));
    else if (TEXT_BUCKETS.includes(s)) out.add(s);
    else throw new Error(`unknown size "${s}" (have ${[...TEXT_BUCKETS, ...Object.keys(PROFILES)].join(', ')})`);
  }
  return [...out];
}

/**
 * One message.
 *   seed, label, runId, index?  -> marker / determinism
 *   sizes?    which text buckets may be chosen (see resolveSizes)
 *   typed?    the device will type it: ASCII, one line (see the header)
 *   media?    { sticker: Item[], gif: Item[] }: may pick a sticker/GIF from these
 *             (Item: { fullUri, previewUri }); omitted or empty lists -> text only
 *   emoji?    false turns off emoji (mixed and emoji-only)
 * -> { marker, pattern, anywhere, text, bucket, kind: 'text'|'sticker'|'gif',
 *      emoji, length, lines, collapses, media? }
 */
export function generate({ seed, label, runId, index, sizes, typed = false, media = null, emoji = true }) {
  const marker = makeMarker(label, runId, index);
  // The run id is left out of the key on purpose: a replay has a new run id.
  const rng = rngFor(seed, `${label}#${index ?? ''}#${typed ? 't' : 'b'}`);

  let buckets = resolveSizes(sizes);
  if (typed) {
    const typedOnly = buckets.filter((b) => TYPED_BUCKETS.includes(b));
    buckets = typedOnly.length ? typedOnly : ['line'];
  } else if (!emoji) {
    buckets = buckets.filter((b) => b !== 'emoji');
    if (!buckets.length) buckets = ['line'];
  }
  const mediaKinds = typed ? [] : MEDIA_KINDS.filter((k) => media && Array.isArray(media[k]) && media[k].length > 0);
  const choices = [...buckets, ...mediaKinds];
  const bucket = weighted(rng, choices, typed ? TYPED_WEIGHTS : WEIGHTS);

  if (MEDIA_KINDS.includes(bucket)) {
    const item = media[bucket][Math.floor(rng() * media[bucket].length)];
    const text = MEDIA_PLACEHOLDER[bucket];
    return {
      marker,
      pattern: markerPattern(marker),
      anywhere: markerAnywhere(marker),
      text,
      bucket,
      kind: bucket,
      emoji: false,
      length: text.length,
      lines: 1,
      collapses: false,
      media: { msgtype: bucket === 'sticker' ? 1 : 2, link: item.fullUri, thumbnail: item.previewUri ?? null },
    };
  }

  let body = bodyFor(rng, bucket, typed);
  let mixed = bucket === 'emoji';
  if (!typed && emoji && ['line', 'lines', 'multiline', 'long'].includes(bucket) && rng() < EMOJI_MIX_RATE) {
    body = mixEmoji(rng, body);
    mixed = true;
  }
  const sep = bucket === 'multiline' && rng() < 0.5 ? '\n' : ' ';
  const text = `${marker}${sep}${body}`;
  const lines = text.split('\n').length;
  return {
    marker,
    pattern: markerPattern(marker),
    anywhere: markerAnywhere(marker),
    text,
    bucket,
    kind: 'text',
    emoji: mixed,
    length: text.length,
    lines,
    collapses: text.length > COLLAPSE_CHARS || lines > COLLAPSE_LINES,
  };
}

/** `count` messages with indexes start..start+count-1. The last `tailCount` use
 * `tailSizes` (and no media unless `tailMedia`), for cases that need the newest
 * few to fit on screen together. */
export function generateMany({ count, start = 1, tailCount = 0, tailSizes, tailMedia = true, ...opts }) {
  const out = [];
  const n = Math.max(0, Number(count) || 0);
  for (let i = 0; i < n; i += 1) {
    const tail = i >= n - Number(tailCount || 0);
    out.push(
      generate({
        ...opts,
        index: start + i,
        ...(tail && tailSizes ? { sizes: tailSizes } : {}),
        ...(tail && !tailMedia ? { media: null } : {}),
      }),
    );
  }
  return out;
}

/** One-line description for logs: `Burst 123-4 long 1234ch/9l collapses emoji`. */
export function describe(msg) {
  const bits = [msg.marker, msg.bucket];
  if (msg.kind === 'text') bits.push(`${msg.length}ch/${msg.lines}l`);
  if (msg.collapses) bits.push('collapses');
  if (msg.emoji) bits.push('emoji');
  if (msg.media) bits.push(msg.media.link);
  return bits.join(' ');
}
