/**
 * Finds the web links and phone numbers in a message's text, so the bubble
 * can make them tappable (the design system's `links` on text content and
 * captions). Pure, no React Native imports; unit-tested.
 *
 * - URLs: `http(s)://…`, `www.…`, and bare `domain.tld/…` for a short list
 *   of common TLDs (so "file.txt" or "v1.2" isn't a link). Trailing
 *   punctuation (".", ",", ")" without an opening one, …) is left out.
 *   `value` is the URL to open, with `https://` added when it had none.
 * - Phone numbers: 10–13 digits, optionally led by "+", with spaces, dashes,
 *   dots or parentheses between groups. `value` is the digits, with the "+"
 *   kept when it was typed. Digit runs inside a URL are not numbers.
 */

export interface TextLink {
  /** UTF-16 offsets into the text; `end` is exclusive. */
  start: number;
  end: number;
  kind: 'url' | 'phone';
  value: string;
}

const TLDS =
  'com|net|org|in|io|co|app|dev|me|info|biz|edu|gov|ai|uk|us|ly|gl|gg|tv|xyz|site|online|store|shop|tech';

const URL_PATTERN = new RegExp(
  String.raw`\b(?:https?:\/\/[^\s<>"]+|www\.[^\s<>"]+|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:${TLDS})\b(?:[/?#][^\s<>"]*)?)`,
  'gi',
);

// Starts at "+" or a digit (or "(" before one) not glued to a letter/digit.
const PHONE_PATTERN = /(?<![\w+])(?:\+|\()?\d[\d\s().-]{8,20}\d(?![\w])/g;

const TRAILING_PUNCTUATION = /[.,;:!?'"]+$/;

function trimUrl(raw: string): string {
  let url = raw.replace(TRAILING_PUNCTUATION, '');
  // A closing bracket belongs to the URL only if it opened one.
  while (/[)\]]$/.test(url)) {
    const close = url.slice(-1);
    const open = close === ')' ? '(' : '[';
    if (url.split(open).length >= url.split(close).length) break;
    url = url.slice(0, -1).replace(TRAILING_PUNCTUATION, '');
  }
  return url;
}

export function findTextLinks(text: string): TextLink[] {
  if (!text) return [];
  const links: TextLink[] = [];

  for (const match of text.matchAll(URL_PATTERN)) {
    const raw = trimUrl(match[0]);
    const start = match.index ?? 0;
    // "name@example.com": an email, not a link to example.com.
    if (start > 0 && text[start - 1] === '@') continue;
    if (!raw.includes('.')) continue;
    const value = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    links.push({ start, end: start + raw.length, kind: 'url', value });
  }

  for (const match of text.matchAll(PHONE_PATTERN)) {
    let raw = match[0];
    let start = match.index ?? 0;
    // Drop an unmatched leading "(" only if it has no ")" partner.
    if (raw.startsWith('(') && !raw.includes(')')) {
      raw = raw.slice(1);
      start += 1;
    }
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 13) continue;
    const end = start + raw.length;
    if (links.some((l) => start < l.end && end > l.start)) continue;
    links.push({
      start,
      end,
      kind: 'phone',
      value: raw.trimStart().startsWith('+') ? `+${digits}` : digits,
    });
  }

  return links.sort((a, b) => a.start - b.start);
}
