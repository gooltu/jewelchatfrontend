// Test-only: builds JWT-shaped jewel codes (unsigned; the app never verifies them).
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** base64url without padding, for ASCII input. */
export function base64Url(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => text.charCodeAt(i + k));
    const n = (a << 16) | ((b || 0) << 8) | (c || 0);
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63];
    if (i + 1 < text.length) out += ALPHABET[(n >> 6) & 63];
    if (i + 2 < text.length) out += ALPHABET[n & 63];
  }
  return out;
}

export const jwt = (payload: object): string =>
  ['e30', base64Url(JSON.stringify(payload)), 'sig'].join('.');
