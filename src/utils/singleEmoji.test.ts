import { isSingleEmoji } from './singleEmoji';

describe('isSingleEmoji', () => {
  it.each([
    ['🥰', 'basic pictograph'],
    ['🙏', 'folded hands'],
    ['👍🏽', 'skin tone'],
    ['🏽', 'bare skin-tone swatch'],
    ['❤️', 'text-default with VS16'],
    ['❤', 'bare heart (older keyboards)'],
    ['☺️', 'smiling face with VS16'],
    ['©️', 'copyright with VS16'],
    ['👩‍💻', 'ZWJ sequence'],
    ['👨‍👩‍👧‍👦', 'family ZWJ sequence'],
    ['❤️‍🔥', 'heart on fire'],
    ['🏳️‍🌈', 'rainbow flag'],
    ['🧑🏾‍🤝‍🧑🏻', 'ZWJ with skin tones'],
    ['🇮🇳', 'regional-indicator flag'],
    ['🏴󠁧󠁢󠁳󠁣󠁴󠁿', 'tag-sequence flag'],
    ['5️⃣', 'keycap'],
    ['#️⃣', 'hash keycap'],
    ['*⃣', 'keycap without VS16'],
    ['  😂 \n', 'surrounding whitespace'],
  ])('%s is one emoji (%s)', (text) => {
    expect(isSingleEmoji(text)).toBe(true);
  });

  it.each([
    ['', 'empty'],
    ['   ', 'whitespace'],
    ['hi 👋', 'text and emoji'],
    ['👋 hi', 'emoji then text'],
    ['😂😂', 'two emojis'],
    ['😂 😂', 'two emojis with a space'],
    ['🇮🇳🇮🇳', 'two flags'],
    ['🇮', 'lone regional indicator'],
    ['5', 'digit'],
    ['#', 'hash'],
    ['*', 'asterisk'],
    ['©', 'bare copyright'],
    ['™', 'bare trade mark'],
    ['❤︎', 'heart with text presentation (VS15)'],
    ['a', 'letter'],
    ['ok', 'word'],
    ['👍🏽👍', 'skin tone then another emoji'],
  ])('%s is not one emoji (%s)', (text) => {
    expect(isSingleEmoji(text)).toBe(false);
  });

  it('handles null and undefined', () => {
    expect(isSingleEmoji(null)).toBe(false);
    expect(isSingleEmoji(undefined)).toBe(false);
  });
});
