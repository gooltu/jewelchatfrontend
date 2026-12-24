/**
 * "Is this message just one emoji?" — decides whether a text message renders
 * large with no bubble, like a sticker (ChatDetailScreen's EmojiStickerBubble).
 *
 * One emoji means one RGI-style emoji sequence, ignoring surrounding
 * whitespace:
 * - a pictograph, optionally with VS16 (U+FE0F) and/or a skin-tone modifier
 *   (👍🏽), including a bare skin-tone swatch;
 * - ZWJ sequences of those (👩‍💻, 👨‍👩‍👧‍👦, ❤️‍🔥, 🏳️‍🌈);
 * - flags: two regional indicators (🇮🇳) or a tag sequence (🏴󠁧󠁢󠁳󠁣󠁴󠁿);
 * - keycaps: [0-9#*], optional VS16, then U+20E3 (5️⃣, #️⃣).
 *
 * A bare digit, "#", "*", ©, ® or ™ (Extended_Pictographic, but text by
 * default) is not an emoji here; neither is text with VS15 (U+FE0E, explicit
 * text presentation).
 *
 * Where `Intl.Segmenter` exists (Node, modern JSC) the text must also be a
 * single grapheme cluster. Hermes has no `Intl.Segmenter`, so on device the
 * whole-string regex alone decides; it only accepts sequences that are one
 * grapheme anyway. If the engine can't compile Unicode property escapes the
 * check returns false, so the message just stays a normal bubble.
 */

// A pictograph, rendered as emoji: Emoji_Presentation by default, or forced
// with VS16, or with a skin tone, or a text-default pictograph above the
// Latin/punctuation/arrow ranges (bare ❤ U+2764, ☺ U+263A, ✌ U+270C, which
// older keyboards send without VS16). Below U+2300 it needs VS16 (©️ ™️ ↔️).
// A lone regional indicator is Emoji_Presentation but only half a flag.
const ELEMENT =
  '(?!\\p{Regional_Indicator})(?:' +
  '\\p{Emoji_Modifier_Base}\\p{Emoji_Modifier}' +
  '|\\p{Extended_Pictographic}\\uFE0F\\p{Emoji_Modifier}?' +
  '|\\p{Emoji_Presentation}\\uFE0F?' +
  '|(?=[\\u2300-\\u{10FFFF}])\\p{Extended_Pictographic}' +
  ')';

const KEYCAP = '[0-9#*]\\uFE0F?\\u20E3';
const FLAG = '\\p{Regional_Indicator}{2}';
const TAG_FLAG = '\\u{1F3F4}[\\u{E0020}-\\u{E007E}]+\\u{E007F}';
const ZWJ_SEQUENCE = `${ELEMENT}(?:\\u200D${ELEMENT})*`;

function compile(): RegExp | null {
  try {
    return new RegExp(`^(?:${KEYCAP}|${FLAG}|${TAG_FLAG}|${ZWJ_SEQUENCE})$`, 'u');
  } catch {
    return null;
  }
}

const SINGLE_EMOJI = compile();

type GraphemeSegmenter = { segment(input: string): Iterable<unknown> };
const segmenter: GraphemeSegmenter | null = (() => {
  const Segmenter = (
    Intl as unknown as { Segmenter?: new (...args: unknown[]) => GraphemeSegmenter }
  ).Segmenter;
  if (typeof Segmenter !== 'function') return null;
  try {
    return new Segmenter(undefined, { granularity: 'grapheme' });
  } catch {
    return null;
  }
})();

/** Longest single emoji worth checking (family ZWJ sequences are ~11 code
 * units, tag flags 14); anything longer is never one emoji. */
const MAX_LENGTH = 32;

function graphemeCount(text: string): number {
  if (!segmenter) return 1;
  const iterator = segmenter.segment(text)[Symbol.iterator]();
  let n = 0;
  while (n < 2 && !iterator.next().done) n++;
  return n;
}

export function isSingleEmoji(text: string | null | undefined): boolean {
  if (!text || !SINGLE_EMOJI) return false;
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MAX_LENGTH) return false;
  return SINGLE_EMOJI.test(trimmed) && graphemeCount(trimmed) === 1;
}
